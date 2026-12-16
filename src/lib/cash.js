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
import { countsAsDebt } from './debt.js';
import { rentalDaysT } from './helpers.js';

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
// Дни аренды — ТАК ЖЕ, как при расчёте цены (rentalDaysT в App.jsx): начатые сутки = целый день,
// по времени выдачи/возврата, льготный час 1 ч. Пример: 10.11 12:00 → 02.12 14:00 = 23 дня (10.11…02.12).
// День i аренды = дата выдачи + i (i = 0 … total−1).
export const billedDays = (start, startTime, end, endTime) => rentalDaysT(start, startTime, end, endTime);
function rentalSpan(r) {
  const start = r.issued_at;
  const end = r.returned_at || r.due_at || start;
  if (!start) return null;
  const total = billedDays(start, r.pickup_time, end, r.return_time);
  return { start, end, total };
}
// Всего дней аренды (как в цене) и сколько из них попадает в [from, to]. День i = выдача + i.
export function rentalTotalDays(r) { const s = rentalSpan(r); return s ? Math.max(1, s.total) : 0; }
export function rentalDaysIn(r, from, to) {
  const s = rentalSpan(r);
  if (!s) return 0;
  const last = isoAdd(s.start, Math.max(1, s.total) - 1);
  const a = s.start > from ? s.start : from;
  const b = last < to ? last : to;
  return a > b ? 0 : Math.round((d0(b) - d0(a)) / DAY) + 1;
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
// выплаты партнёрам и платежи по рассрочкам — уходят из кассы, но это не расходы бизнеса (16.12.2026)
export const isPayout = (m) => m.source === 'payout' || m.source === 'installment_payment';
const isReceipt = (m) => m.source === 'payment' || m.source === 'refund';

// accounts: cash_accounts; movements: v_cash_movements с op_date <= to (все до конца периода).
// Поступления «по дням» (решение владельца 01.12.2026): полученные деньги за аренду делятся по дням аренды.
//   аванс на дату T = оплачено (≤T, не больше суммы аренды) − заработано по дням до T включительно
//   advStart — аванс на день перед периодом (деньги уже в остатке на начало, но относятся к этому и следующим месяцам)
//   advEnd   — аванс на конец периода (получено заранее за следующие месяцы)
//   Поступления за период по дням = получено в периоде − advEnd + advStart
//   Остаток на начало (без авансов) = остаток кассы − advStart  →  начало + по дням + заранее − расходы = конец (= сейф)
export function advanceTotals(rentals, payments, from, to) {
  const sum = (list) => { const o = {}; for (const a of list) o[a.currency] = (o[a.currency] || 0) + a.advance; return o; };
  const startList = advances(rentals, payments, isoAdd(from, -1), from, to);
  const endList = advances(rentals, payments, to);
  return { advStart: sum(startList), advEnd: sum(endList), startList, endList };
}

export function computeKassa(accounts, movements, from, to) {
  const acc = {};
  for (const a of accounts) {
    acc[a.id] = { account: a, start: Number(a.opening_balance || 0), receipts: 0, expenses: 0, payouts: 0, transfers: 0, end: 0, started: a.opening_date <= to };
  }
  for (const m of movements) {
    const x = acc[m.account_id];
    if (!x || m.op_date > to) continue;
    const amt = Number(m.amount || 0);
    if (m.op_date < from) { x.start += amt; continue; }
    if (isTransfer(m)) x.transfers += amt;
    else if (isExpense(m)) x.expenses += -amt;   // расход храним положительным
    else if (isPayout(m)) x.payouts += -amt;     // выплата — тоже положительной
    else x.receipts += amt;                       // оплаты минус возвраты
  }
  const byCurrency = {};
  for (const x of Object.values(acc)) {
    x.end = x.start + x.receipts - x.expenses - x.payouts + x.transfers;
    const c = x.account.currency;
    const t = (byCurrency[c] ||= { start: 0, receipts: 0, expenses: 0, payouts: 0, transfers: 0, end: 0 });
    for (const k of ['start', 'receipts', 'expenses', 'payouts', 'transfers', 'end']) t[k] += x[k];
  }
  return { accounts: Object.values(acc), byCurrency };
}

// Поступления по машинам за период.
// «Оплата старого долга» — та часть платежа, которая покрывает долг, накопленный ДО начала периода:
//   долг на начало = заработано по аренде до начала периода − оплачено до начала периода (≥ 0).
// Так помечается и долг по завершённой аренде (май, оплачено в сентябре), и долг за прошлые месяцы
// по аренде, которая ещё идёт (23.10–22.12, оплачено в декабре за октябрь–ноябрь).
// payments — все живые платежи (нужны оплаты ДО начала периода, которых нет в движениях кассы).
export function receiptsByCar(movements, rentalsById, from, to, payments = []) {
  const prevDay = isoAdd(from, -1);
  const paidBefore = {};
  for (const p of payments) {
    if ((p.kind || 'rental') !== 'rental' || p.paid_at >= from) continue;
    paidBefore[p.rental_id] = (paidBefore[p.rental_id] || 0) + Number(p.amount || 0);
  }
  const oldLeft = {}; // сколько долга «до периода» ещё не покрыто платежами периода, по аренде
  const rows = movements
    .filter((m) => isReceipt(m) && m.op_date >= from && m.op_date <= to)
    .sort((a, b) => (a.op_date < b.op_date ? -1 : a.op_date > b.op_date ? 1 : a.source_id - b.source_id));
  const cars = {};
  for (const m of rows) {
    const r = rentalsById[m.rental_id];
    const amt = Number(m.amount);
    let oldAmount = 0;
    if (r && amt > 0 && (m.kind || 'rental') === 'rental') {
      if (!(m.rental_id in oldLeft)) oldLeft[m.rental_id] = Math.max(0, earnedThrough(r, prevDay) - (paidBefore[m.rental_id] || 0));
      oldAmount = Math.min(amt, oldLeft[m.rental_id]);
      oldLeft[m.rental_id] -= oldAmount;
    }
    const key = m.car_id ?? 'none';
    const c = (cars[key] ||= { car_id: m.car_id, sums: {}, oldSums: {}, rows: [] });
    c.sums[m.currency] = (c.sums[m.currency] || 0) + amt;
    if (oldAmount) c.oldSums[m.currency] = (c.oldSums[m.currency] || 0) + oldAmount;
    c.rows.push({ ...m, rental: r || null, oldAmount, oldDebt: oldAmount > 0 });
  }
  return cars;
}

// Поступления по машинам ПО ДНЯМ: к деньгам, полученным в периоде, добавляем оплаты, полученные раньше
// за дни периода (advStart), и вычитаем полученное заранее за следующие месяцы (advEnd).
// Итог по машинам = строка «Поступления за период» в жёлтой таблице.
export function addAdvanceRows(byCar, startList, endList, from, to) {
  const push = (a, sign, source, date) => {
    const r = a.rental;
    const key = r.car_id ?? 'none';
    const c = (byCar[key] ||= { car_id: r.car_id, sums: {}, oldSums: {}, rows: [] });
    const amount = sign * a.advance;
    c.sums[a.currency] = (c.sums[a.currency] || 0) + amount;
    c.rows.push({ source, source_id: r.id, op_date: date, rental_id: r.id, rental: r, car_id: r.car_id, currency: a.currency, amount, oldAmount: 0, oldDebt: false, kind: 'rental' });
  };
  for (const a of startList) if (a.advance > 0) push(a, +1, 'adv_in', from);
  for (const a of endList) if (a.advance > 0) push(a, -1, 'adv_out', to);
  for (const c of Object.values(byCar)) c.rows.sort((x, y) => (x.op_date < y.op_date ? -1 : x.op_date > y.op_date ? 1 : 0));
  return byCar;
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
    if (!countsAsDebt(r)) continue; // единое правило: src/lib/debt.js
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
  payout: 'Выплата партнёру', installment_payment: 'Платёж по рассрочке',
};
