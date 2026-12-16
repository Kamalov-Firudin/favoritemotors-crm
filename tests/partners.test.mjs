// Распределение прибыли 70/30 и рассрочки. Запуск: npm test
import assert from 'node:assert/strict';
import { distribution, shareOf, installmentSchedule, paymentDate, installmentReminders, shiftYm } from '../src/lib/partners.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };
const partners = [{ id: 1, role: 'investor', title: 'Инвестор', share_pct: 70, sort_order: 1 }, { id: 2, role: 'partner', title: 'Партнёр', share_pct: 30, sort_order: 2 }];
const profit = { '2026-12': { TRY: 3280000, USD: 86000 }, '2027-01': { TRY: 1000000 } };
const pf = (ym) => profit[ym] || {};

ok('доля 70% от 32 800 ₺ = 22 960 ₺', () => assert.equal(shareOf({ TRY: 3280000 }, 70).TRY, 2296000));
ok('доля 30% от 860 $ = 258 $', () => assert.equal(shareOf({ USD: 86000 }, 30).USD, 25800));
ok('доля 70% + 30% = вся прибыль', () => { const p = { TRY: 3280001 }; assert.equal(shareOf(p, 70).TRY + shareOf(p, 30).TRY, 3280001); });

const payouts = [
  { id: 1, partner_id: 1, kind: 'installment', installment_id: 10, month: '2026-12-01', pay_date: '2027-01-05', amount: 1200000, currency: 'TRY', from_share: true },
  { id: 2, partner_id: 1, kind: 'payout', month: '2026-12-01', pay_date: '2027-01-05', amount: 40000, currency: 'USD', from_share: true },
  { id: 3, partner_id: 2, kind: 'payout', month: '2026-12-01', pay_date: '2027-01-05', amount: 984000, currency: 'TRY', from_share: true },
  { id: 4, partner_id: 1, kind: 'payout', month: '2026-12-01', pay_date: '2027-01-06', amount: 999, currency: 'TRY', deleted_at: 'x' },
  { id: 5, partner_id: 1, kind: 'installment', installment_id: 11, month: '2026-12-01', pay_date: '2027-01-07', amount: 500000, currency: 'TRY', from_share: false },
];
const dec = distribution('2026-12', partners, payouts, pf);
const inv = dec[0], par = dec[1];
ok('инвестор: доля декабря 22 960 ₺ и 602 $', () => assert.deepEqual(inv.share, { TRY: 2296000, USD: 60200 }));
ok('инвестор: остаток = доля − рассрочка − выплата (удалённая и «из общих» не считаются)', () => assert.deepEqual(inv.remaining, { TRY: 1096000, USD: 20200 }));
ok('инвестор: в списке видна и оплата «из общих денег», но долю она не уменьшает', () => { assert.equal(inv.deductions.length, 3); assert.equal(inv.paid.TRY, 1200000); });
ok('партнёр: 9 840 ₺ выплачены, осталось 258 $', () => assert.deepEqual(par.remaining, { USD: 25800 }));
ok('первый месяц — переноса нет', () => assert.deepEqual(inv.carry, {}));

const jan = distribution('2027-01', partners, payouts, pf);
ok('январь: остаток декабря переходит («осталось с прошлых месяцев»)', () => assert.deepEqual(jan[0].carry, { TRY: 1096000, USD: 20200 }));
ok('январь: остаток = перенос + доля января', () => assert.deepEqual(jan[0].remaining, { TRY: 1096000 + 700000, USD: 20200 }));
ok('до начала распределения (ноябрь) — ничего', () => { const nov = distribution('2026-11', partners, payouts, pf); assert.deepEqual(nov[0].share, {}); assert.deepEqual(nov[0].remaining, {}); });
ok('убыток месяца уменьшает остаток', () => { const d = distribution('2026-12', partners, [], () => ({ TRY: -100000 })); assert.equal(d[0].remaining.TRY, -70000); });

ok('дата платежа: 05.06 → 7-й платёж 05.12', () => assert.equal(paymentDate('2026-06-05', 7), '2026-12-05'));
ok('дата платежа 31-го: в феврале — последний день', () => assert.equal(paymentDate('2026-01-31', 2), '2026-02-28'));
ok('месяц вперёд через смену года', () => assert.equal(shiftYm('2026-12', 1), '2027-01'));

const inst = { id: 10, car_id: 5, total_amount: 14400000, currency: 'TRY', down_payment: 0, payments_count: 12, payment_amount: 1200000, first_payment_date: '2026-06-05', paid_before: 6 };
const s1 = installmentSchedule(inst, payouts, '2026-12-16');
ok('рассрочка 3008: 6 до CRM + 1 в CRM = 7 из 12', () => assert.equal(s1.paidCount, 7));
ok('оплачено 84 000 ₺, осталось 60 000 ₺', () => { assert.equal(s1.paidAmount, 8400000); assert.equal(s1.left, 6000000); });
ok('следующий платёж — 05.01.2027', () => { assert.equal(s1.next.date, '2027-01-05'); assert.equal(s1.next.status, 'next'); });
const s2 = installmentSchedule({ ...inst, paid_before: 5 }, [], '2026-12-16');
ok('оплачено 5: платежи 05.11 и 05.12 просрочены', () => { assert.equal(s2.late.length, 2); assert.equal(s2.late[0].date, '2026-11-05'); assert.equal(s2.next.date, '2026-11-05'); });
ok('первый взнос входит в «оплачено»', () => assert.equal(installmentSchedule({ ...inst, down_payment: 2000000, paid_before: 0 }, [], '2026-05-01').paidAmount, 2000000));
ok('напоминание: платёж через 3 дня', () => {
  const r = installmentReminders([inst], payouts, [{ id: 5, name: '3008' }], '2027-01-02');
  assert.equal(r.length, 1); assert.equal(r[0].kind, 'soon'); assert.equal(r[0].car.name, '3008');
});
ok('напоминание: просроченный платёж', () => assert.equal(installmentReminders([{ ...inst, paid_before: 0 }], [], [], '2026-07-10')[0].kind, 'late'));
console.log(`\nИтого проверок: ${n}`);

// ── Касса: выплаты уходят из кассы отдельной строкой, не в «расходы» ──
import { computeKassa } from '../src/lib/cash.js';
{
  const accs = [{ id: 1, currency: 'TRY', opening_balance: 10000000, opening_date: '2026-12-01' }];
  const mv = [
    { op_date: '2026-12-10', account_id: 1, amount: 5000000, source: 'payment', kind: 'rental' },
    { op_date: '2026-12-11', account_id: 1, amount: -1000000, source: 'car_expense' },
    { op_date: '2026-12-31', account_id: 1, amount: -1200000, source: 'installment_payment', kind: 'installment' },
    { op_date: '2026-12-31', account_id: 1, amount: -984000, source: 'payout', kind: 'payout' },
  ];
  const k = computeKassa(accs, mv, '2026-12-01', '2026-12-31').byCurrency.TRY;
  ok('Касса: расходы — только расходы (10 000 ₺)', () => assert.equal(k.expenses, 1000000));
  ok('Касса: выплаты и рассрочки отдельно (21 840 ₺)', () => assert.equal(k.payouts, 2184000));
  ok('Касса: конец = начало + приход − расходы − выплаты', () => assert.equal(k.end, 10000000 + 5000000 - 1000000 - 2184000));
}
console.log(`Итого проверок: ${n}`);
