// src/lib/cash.js — расчёты «Кассы» (без React и без запросов — чистые функции, покрыты тестами).
//
// Касса = реальные деньги по кассам (cash_accounts) с даты старта каждой кассы (opening_date).
//   остаток на начало периода = стартовый остаток + все движения ДО начала периода
//   остаток на конец          = начало + поступления − расходы ± переводы
// Движения берутся из представления v_cash_movements (БД): там уже отброшены операции
// до старта кассы, из корзины и у аренд в корзине; операции без кассы отнесены к кассе
// по умолчанию своей валюты.
//
// Аванс («деньги уже в кассе, аренда ещё не отработана») считается по той же логике
// распределения по дням, что monthSplit в «Финансах (как было)»: день i аренды = дата начала + i.
// Все суммы — целые минимальные единицы (×100). Валюты никогда не складываются.

export const CUR_ORDER = ['USD', 'EUR', 'TRY'];
const DAY = 86400000;

const d0 = (iso) => Date.parse(iso + 'T00:00:00Z');
export const isoAdd = (iso, days) => new Date(d0(iso) + days * DAY).toISOString().slice(0, 10);

// ── Периоды ─────────────────────────────────────────────────────────────────
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const from = `${ym}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${ym}-${String(last).padStart(2, '0')}` };
}
export function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}
export function weekRange(todayIso) {
  const dow = (new Date(d0(todayIso)).getUTCDay() + 6) % 7; // пн = 0
  const from = isoAdd(todayIso, -dow);
  return { from, to: isoAdd(from, 6) };
}
// Местная дата (Турция), а не UTC — иначе с 00:00 до 03:00 «сегодня» = вчера.
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Начисление по дням ───────────────────────────────────────────────────────
function rentalSpan(r) {
  const start = r.issued_at;
  const end = r.returned_at || r.due_at || start;
  if (!start) return null;
  const total = Math.round((d0(end) - d0(start)) / DAY);
  return { start, end, total };
}
// Сколько из суммы аренды заработано по дату T включительно.
export function earnedThrough(r, T) {
  const amt = Number(r.amount) || 0;
  const s = rentalSpan(r);
  if (!s || !T) return 0;
  if (T < s.start) return 0;
  if (s.total <= 0) return amt; // однодневная/без срока — целиком в день выдачи
  const days = Math.min(s.total, Math.max(0, Math.round((d0(T) - d0(s.start)) / DAY) + 1));
  return days >= s.total ? amt : Math.round((amt * days) / s.total);
}
// Сколько заработано в периоде [from, to].
export function earnedBetween(r, from, to) {
  return earnedThrough(r, to) - earnedThrough(r, isoAdd(from, -1));
}

// Аванс по аренде на дату T: оплачено (аренда, по T) сверх уже заработанного, не больше суммы аренды.
export function advanceAt(r, rentalPayments, T) {
  if (r.status === 'cancelled' || r.deleted_at) return 0;
  const paid = rentalPayments
    .filter((p) => p.rental_id === r.id && (p.kind || 'rental') === 'rental' && p.paid_at <= T)
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const amt = Number(r.amount) || 0;
  return Math.max(0, Math.min(paid, amt) - earnedThrough(r, T));
}

// Список авансов на дату T (для строки «из них аванс…» и блока «Перешло из прошлого месяца»).
// nextFrom/nextTo — если заданы, считается, какая часть аванса будет заработана в этом периоде.
export function advances(rentals, payments, T, nextFrom, nextTo) {
  const byRental = {};
  for (const p of payments) (byRental[p.rental_id] ||= []).push(p);
  const out = [];
  for (const r of rentals) {
    const adv = advanceAt(r, byRental[r.id] || [], T);
    if (adv <= 0) continue;
    const next = nextFrom ? Math.min(adv, earnedBetween(r, nextFrom, nextTo)) : null;
    out.push({ rental: r, currency: r.currency, advance: adv, next });
  }
  return out;
}

// ── Касса ────────────────────────────────────────────────────────────────────
const isTransfer = (m) => m.source === 'transfer_in' || m.source === 'transfer_out';
const isExpense = (m) => m.source === 'car_expense' || m.source === 'office_expense';
const isReceipt = (m) => m.source === 'payment' || m.source === 'refund';

// accounts: cash_accounts; movements: v_cash_movements с op_date <= to (все до конца периода).
export function computeKassa(accounts, movements, from, to) {
  const acc = {};
  for (const a of accounts) {
    acc[a.id] = { account: a, start: Number(a.opening_balance || 0), receipts: 0, expenses: 0, transfers: 0, end: 0, started: a.opening_date <= to };
  }
  for (const m of movements) {
    const x = acc[m.account_id];
    if (!x || m.op_date > to) continue;
    const amt = Number(m.amount || 0);
    if (m.op_date < from) { x.start += amt; continue; }
    if (isTransfer(m)) x.transfers += amt;
    else if (isExpense(m)) x.expenses += -amt;   // расход храним положительным
    else x.receipts += amt;                       // оплаты минус возвраты
  }
  const byCurrency = {};
  for (const x of Object.values(acc)) {
    x.end = x.start + x.receipts - x.expenses + x.transfers;
    const c = x.account.currency;
    const t = (byCurrency[c] ||= { start: 0, receipts: 0, expenses: 0, transfers: 0, end: 0 });
    for (const k of ['start', 'receipts', 'expenses', 'transfers', 'end']) t[k] += x[k];
  }
  return { accounts: Object.values(acc), byCurrency };
}

// Поступления по машинам за период. «Старый долг» — аренда закончилась до начала периода.
export function receiptsByCar(movements, rentalsById, from, to) {
  const cars = {};
  for (const m of movements) {
    if (!isReceipt(m) || m.op_date < from || m.op_date > to) continue;
    const r = rentalsById[m.rental_id];
    const end = r ? (r.returned_at || r.due_at || r.issued_at) : null;
    const oldDebt = !!(end && end < from);
    const key = m.car_id ?? 'none';
    const c = (cars[key] ||= { car_id: m.car_id, sums: {}, oldSums: {}, rows: [] });
    c.sums[m.currency] = (c.sums[m.currency] || 0) + Number(m.amount);
    if (oldDebt) c.oldSums[m.currency] = (c.oldSums[m.currency] || 0) + Number(m.amount);
    c.rows.push({ ...m, rental: r || null, oldDebt });
  }
  for (const c of Object.values(cars)) c.rows.sort((a, b) => (a.op_date < b.op_date ? -1 : a.op_date > b.op_date ? 1 : 0));
  return cars;
}

export function expensesByCategory(movements, from, to) {
  const cats = {};
  for (const m of movements) {
    if (!isExpense(m) || m.op_date < from || m.op_date > to) continue;
    const key = (m.source === 'office_expense' ? 'Офис · ' : 'Машины · ') + (m.category || 'Прочее');
    const c = (cats[key] ||= { key, sums: {}, rows: [] });
    c.sums[m.currency] = (c.sums[m.currency] || 0) + -Number(m.amount);
    c.rows.push(m);
  }
  return Object.values(cats).sort((a, b) => a.key.localeCompare(b.key, 'ru'));
}

// Долг клиентов «сейчас» по машинам: только выданные и завершённые аренды (бронь — не долг).
export function debtByCar(rentals) {
  const out = {};
  for (const r of rentals) {
    if (r.deleted_at || (r.status !== 'active' && r.status !== 'completed')) continue;
    const d = Number(r.amount || 0) - Number(r.paid || 0);
    if (d <= 0) continue;
    const c = (out[r.car_id] ||= {});
    c[r.currency] = (c[r.currency] || 0) + d;
  }
  return out;
}

export const MOVEMENT_LABELS = {
  payment: 'Оплата', refund: 'Возврат клиенту', car_expense: 'Расход машины',
  office_expense: 'Расход офиса', transfer_out: 'Перевод (ушло)', transfer_in: 'Перевод (пришло)',
};
