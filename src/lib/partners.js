// src/lib/partners.js — распределение прибыли и рассрочки (16.12.2026). Чистые функции, покрыты тестами.
//
// Решения владельца:
//   • доли: Инвестор 70% (покупает машины), Партнёр 30% (ведёт бизнес) — таблица partners;
//   • распределение начинается с декабря 2026 (DISTRIBUTION_START);
//   • прибыль к разделу = общая прибыль месяца из «Отчётов» (по дням аренды − расходы машин − офиса), по валютам;
//   • выплаты и платежи по рассрочкам вносятся вручную; платёж «за счёт доли» уменьшает остаток этого партнёра;
//   • невыплаченный остаток переходит на следующий месяц;
//   • раздел и выплаты — в $ по курсу месяца (16.12.2026).
import { isoAdd, computeKassa, advances, earnedThrough } from './cash.js';
import { toTarget, convert } from './fx.js';

export const DISTRIBUTION_START = '2026-12';
const CURS = ['TRY', 'USD', 'EUR'];

export const shiftYm = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
export const ymRange = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return { from: `${ym}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};
const add = (o, c, v) => { if (v) o[c] = (o[c] || 0) + v; };
const live = (l) => (l || []).filter((x) => !x.deleted_at);

// Доля партнёра от прибыли по валютам. Округление до копейки; при убытке доля тоже отрицательная.
export function shareOf(profit, pct) {
  const o = {};
  for (const c of CURS) if (profit?.[c]) o[c] = Math.round(profit[c] * Number(pct) / 100);
  return o;
}

// Распределение за месяц ym — ВСЁ В ДОЛЛАРАХ (решение владельца 16.12.2026: выплаты только в $;
// Касса как есть — в конце месяца лиры меняют на доллары обычным «⇄ Перевод / обмен» и выплачивают в $).
//   profitFor(ym) → { TRY: …, USD: … } — общая прибыль месяца из «Отчётов» (по валютам)
//   rates — fx_rates; лиры/евро переводятся в $ по курсу ТОГО месяца
//   payouts — все записи partner_payouts; выплаты в $, платежи по рассрочке — в валюте договора,
//             из доли вычитаются в $ по курсу месяца, за который внесены
// → [{ partner, share, carry, deductions: [{…payout, usd}], paid, remaining, missing: ['2026-12', …] }]
//   Суммы — числа в центах $. missing — месяцы без курса (тогда часть сумм не переведена и итог неполный).
export function distribution(ym, partners, payouts, profitFor, rates = [], start = DISTRIBUTION_START) {
  const ps = [...(partners || [])].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const pay = live(payouts);
  const usdOf = (sums, m, miss) => { const r = toTarget(sums, rates, m, 'USD'); if (r.missing.length && !miss.includes(m)) miss.push(m); return r.total; };
  const payUsd = (x, miss) => {
    const m = String(x.month).slice(0, 7);
    if (x.currency === 'USD') return Number(x.amount);
    const v = convert(rates, m, Number(x.amount), x.currency, 'USD');
    if (v == null) { if (!miss.includes(m)) miss.push(m); return 0; }
    return v;
  };
  const out = [];
  for (const p of ps) {
    const missing = [];
    let carry = 0;
    if (ym > start) {
      for (let m = start; m < ym; m = shiftYm(m, 1)) {
        carry += Math.round(usdOf(profitFor(m), m, missing) * Number(p.share_pct) / 100);
        for (const x of pay) if (x.partner_id === p.id && x.from_share !== false && String(x.month).slice(0, 7) === m) carry -= payUsd(x, missing);
      }
    }
    const share = ym >= start ? Math.round(usdOf(profitFor(ym), ym, missing) * Number(p.share_pct) / 100) : 0;
    const deductions = pay.filter((x) => x.partner_id === p.id && String(x.month).slice(0, 7) === ym)
      .sort((a, b) => (a.pay_date < b.pay_date ? -1 : a.pay_date > b.pay_date ? 1 : a.id - b.id))
      .map((x) => ({ ...x, usd: payUsd(x, missing) }));
    const paid = deductions.filter((x) => x.from_share !== false).reduce((a, x) => a + x.usd, 0);
    out.push({ partner: p, share, carry, deductions, paid, remaining: share + carry - paid, missing: missing.sort() });
  }
  return out;
}

// Дата n-го платежа (n с 1): то же число месяца, что у первого; если в месяце нет такого дня — последний день.
export function paymentDate(first, n) {
  const [y, m, d] = first.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + (n - 1), Math.min(d, last))).toISOString().slice(0, 10);
}

// График рассрочки: [{ n, date, amount, status: 'paid'|'next'|'late'|'future' }] и итоги.
// Оплаченными считаются: paid_before первых платежей + по одному на каждую запись платежа в CRM.
// Полных месяцев (с округлением вверх) от today до due: 16.12 → 10.01 = 1, 16.12 → 16.03 = 3.
export function monthsLeft(today, due) {
  if (!due || due < today) return 0;
  const [y1, m1, d1] = today.split('-').map(Number), [y2, m2, d2] = due.split('-').map(Number);
  let n = (y2 - y1) * 12 + (m2 - m1);
  if (d2 > d1) n += 1;
  return Math.max(1, n);
}

export function installmentSchedule(inst, payouts, today) {
  const mine = live(payouts).filter((x) => x.installment_id === inst.id && x.kind === 'installment');
  const paidInCrm = mine.length;
  const paidSum = mine.reduce((s, x) => s + Number(x.amount), 0);
  if (inst.kind === 'flexible') return flexibleSummary(inst, paidSum, today);
  const paidCount = Math.min(inst.payments_count, Number(inst.paid_before || 0) + paidInCrm);
  const items = [];
  let nextMarked = false;
  for (let n = 1; n <= inst.payments_count; n++) {
    const date = paymentDate(inst.first_payment_date, n);
    let status = 'future';
    if (n <= paidCount) status = 'paid';
    else if (date < today) status = 'late';
    else if (!nextMarked) { status = 'next'; nextMarked = true; }
    items.push({ n, date, amount: Number(inst.payment_amount), status });
  }
  const paidAmount = Number(inst.down_payment || 0) + Number(inst.paid_before || 0) * Number(inst.payment_amount) + paidSum;
  const total = Number(inst.total_amount);
  const late = items.filter((x) => x.status === 'late');
  const next = items.find((x) => x.status === 'late' || x.status === 'next') || null;
  return {
    items, paidCount, paidAmount, total,
    left: Math.max(0, total - paidAmount),
    pct: total ? Math.min(1, paidAmount / total) : 0,
    next, late, done: paidCount >= inst.payments_count,
  };
}

// Свободная рассрочка: сумма фиксирована, платежи любые, есть только срок «выплатить до».
function flexibleSummary(inst, paidSum, today) {
  const total = Number(inst.total_amount);
  const paidAmount = Number(inst.down_payment || 0) + Number(inst.paid_before_amount || 0) + paidSum;
  const left = Math.max(0, total - paidAmount);
  const done = left <= 0;
  const months = monthsLeft(today, inst.due_date);
  const overdue = !done && inst.due_date < today;
  return {
    flexible: true, items: [], paidCount: null, paidAmount, total, left,
    pct: total ? Math.min(1, paidAmount / total) : 0,
    due: inst.due_date, monthsLeft: months, overdue,
    perMonth: !done && months > 0 ? Math.ceil(left / months) : 0, // подсказка: в среднем в месяц, чтобы уложиться
    next: null, late: [], done,
  };
}

// Напоминания по рассрочкам: просроченные и платежи в ближайшие `days` дней.
export function installmentReminders(installments, payouts, cars, today, days = 3) {
  const out = [];
  const until = isoAdd(today, days);
  for (const inst of live(installments)) {
    const s = installmentSchedule(inst, payouts, today);
    const car = (cars || []).find((c) => c.id === inst.car_id);
    if (s.flexible) {
      // свободная: после срока с долгом — просрочка; за 30 дней до срока с долгом — напоминание
      if (s.overdue) out.push({ inst, car, item: { n: 'due', date: s.due, amount: s.left }, kind: 'late', flexible: true });
      else if (!s.done && s.due <= isoAdd(today, 30)) out.push({ inst, car, item: { n: 'due', date: s.due, amount: s.left }, kind: 'soon', flexible: true });
      continue;
    }
    for (const it of s.late) out.push({ inst, car, item: it, kind: 'late' });
    const soon = s.items.find((x) => x.status === 'next' && x.date <= until);
    if (soon) out.push({ inst, car, item: soon, kind: 'soon' });
  }
  return out;
}

// ── Сверка с кассой (16.12.2026) ─────────────────────────────────────────────
// Почему «Прибыль к разделу» ≠ деньги в кассе: касса — все деньги на сегодня (включая остаток прошлых месяцев
// и оплаты вперёд), прибыль — заработано по дням минус расходы. Сверка показывает, сколько из кассы можно
// раздать без риска: в кассе − получено заранее (за дни после T, это деньги клиентов за будущие дни).
// Долги клиентов (заработано, но не оплачено) — ещё придут; в «свободные» не входят.
// Всё по валютам; в $ переводит вызывающий по курсу месяца.
export function cashCheck({ accounts, movements, rentals, payments }, T) {
  const cash = {};
  for (const [c, v] of Object.entries(computeKassa((accounts || []).filter((a) => !a.opening_date || a.opening_date <= T), movements || [], T, T).byCurrency)) if (v.end) cash[c] = v.end;
  const adv = {};
  for (const a of advances(rentals || [], payments || [], T)) adv[a.currency] = (adv[a.currency] || 0) + a.advance;
  const paidBy = {};
  for (const p of payments || []) {
    if ((p.kind || 'rental') !== 'rental' || p.paid_at > T) continue;
    paidBy[p.rental_id] = (paidBy[p.rental_id] || 0) + Number(p.amount || 0);
  }
  const debts = {}; let debtCount = 0;
  for (const r of rentals || []) {
    if (r.deleted_at || r.status === 'cancelled' || r.status === 'reserved') continue;
    const owed = earnedThrough(r, T) - Math.min(paidBy[r.id] || 0, Number(r.amount) || 0);
    if (owed > 0) { debts[r.currency] = (debts[r.currency] || 0) + owed; debtCount += 1; }
  }
  const free = {};
  for (const c of new Set([...Object.keys(cash), ...Object.keys(adv)])) {
    const v = (cash[c] || 0) - (adv[c] || 0);
    if (v) free[c] = v;
  }
  return { cash, adv, free, debts, debtCount };
}

// Сумма по валютам → $ по курсу месяца. { usd, missing:[валюты без курса] }
export function sumUsd(o, rates, ym) {
  let usd = 0; const missing = [];
  for (const [c, v] of Object.entries(o || {})) {
    if (!v) continue;
    const x = c === 'USD' ? v : convert(rates, ym, v, c, 'USD');
    if (x == null) missing.push(c); else usd += x;
  }
  return { usd: Math.round(usd), missing };
}
