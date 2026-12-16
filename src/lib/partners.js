// src/lib/partners.js — распределение прибыли и рассрочки (16.12.2026). Чистые функции, покрыты тестами.
//
// Решения владельца:
//   • доли: Инвестор 70% (покупает машины), Партнёр 30% (ведёт бизнес) — таблица partners;
//   • распределение начинается с декабря 2026 (DISTRIBUTION_START);
//   • прибыль к разделу = общая прибыль месяца из «Отчётов» (по дням аренды − расходы машин − офиса), по валютам;
//   • выплаты и платежи по рассрочкам вносятся вручную; платёж «за счёт доли» уменьшает остаток этого партнёра;
//   • невыплаченный остаток переходит на следующий месяц.
import { isoAdd } from './cash.js';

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

// Распределение за месяц ym.
//   profitFor(ym) → { TRY: …, USD: … } — общая прибыль месяца (из «Отчётов»)
//   payouts — все записи partner_payouts
// → [{ partner, share, carry, deductions: [payout…], paid, remaining }]
export function distribution(ym, partners, payouts, profitFor, start = DISTRIBUTION_START) {
  const ps = [...(partners || [])].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const pay = live(payouts);
  const out = [];
  for (const p of ps) {
    const carry = {};
    if (ym > start) {
      for (let m = start; m < ym; m = shiftYm(m, 1)) {
        const sh = shareOf(profitFor(m), p.share_pct);
        for (const c of Object.keys(sh)) add(carry, c, sh[c]);
        for (const x of pay) if (x.partner_id === p.id && x.from_share !== false && String(x.month).slice(0, 7) === m) add(carry, x.currency, -Number(x.amount));
      }
    }
    const share = ym >= start ? shareOf(profitFor(ym), p.share_pct) : {};
    const deductions = pay.filter((x) => x.partner_id === p.id && String(x.month).slice(0, 7) === ym)
      .sort((a, b) => (a.pay_date < b.pay_date ? -1 : a.pay_date > b.pay_date ? 1 : a.id - b.id));
    const paid = {};
    for (const x of deductions) if (x.from_share !== false) add(paid, x.currency, Number(x.amount));
    const remaining = {};
    for (const c of CURS) {
      const v = (share[c] || 0) + (carry[c] || 0) - (paid[c] || 0);
      if (v) remaining[c] = v;
    }
    for (const c of Object.keys(carry)) if (!carry[c]) delete carry[c];
    out.push({ partner: p, share, carry, deductions, paid, remaining });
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
export function installmentSchedule(inst, payouts, today) {
  const mine = live(payouts).filter((x) => x.installment_id === inst.id && x.kind === 'installment');
  const paidInCrm = mine.length;
  const paidSum = mine.reduce((s, x) => s + Number(x.amount), 0);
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

// Напоминания по рассрочкам: просроченные и платежи в ближайшие `days` дней.
export function installmentReminders(installments, payouts, cars, today, days = 3) {
  const out = [];
  const until = isoAdd(today, days);
  for (const inst of live(installments)) {
    const s = installmentSchedule(inst, payouts, today);
    const car = (cars || []).find((c) => c.id === inst.car_id);
    for (const it of s.late) out.push({ inst, car, item: it, kind: 'late' });
    const soon = s.items.find((x) => x.status === 'next' && x.date <= until);
    if (soon) out.push({ inst, car, item: soon, kind: 'soon' });
  }
  return out;
}
