// Распределение прибыли 70/30 и рассрочки. Запуск: npm test
import assert from 'node:assert/strict';
import { distribution, shareOf, installmentSchedule, paymentDate, installmentReminders, shiftYm, monthsLeft, cashCheck, sumUsd } from '../src/lib/partners.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };
const partners = [{ id: 1, role: 'investor', title: 'Инвестор', share_pct: 70, sort_order: 1 }, { id: 2, role: 'partner', title: 'Партнёр', share_pct: 30, sort_order: 2 }];
const profit = { '2026-12': { TRY: 3280000, USD: 86000 }, '2027-01': { TRY: 1000000 } };
const pf = (ym) => profit[ym] || {};

ok('доля 70% от 32 800 ₺ = 22 960 ₺', () => assert.equal(shareOf({ TRY: 3280000 }, 70).TRY, 2296000));
ok('доля 30% от 860 $ = 258 $', () => assert.equal(shareOf({ USD: 86000 }, 30).USD, 25800));
ok('доля 70% + 30% = вся прибыль', () => { const p = { TRY: 3280001 }; assert.equal(shareOf(p, 70).TRY + shareOf(p, 30).TRY, 3280001); });

const rates = [{ month: '2026-12-01', usd_try: 35, eur_try: 38 }, { month: '2027-01-01', usd_try: 36, eur_try: 39 }];
// декабрь: 35 000 ₺ (= 1 000 $) + 1 000 $ = 2 000 $ прибыли
const profit2 = { '2026-12': { TRY: 3500000, USD: 100000 }, '2027-01': { TRY: 3600000 } };
const pf2 = (ym) => profit2[ym] || {};
const payouts = [
  { id: 1, partner_id: 1, kind: 'installment', installment_id: 10, month: '2026-12-01', pay_date: '2027-01-05', amount: 1200000, currency: 'TRY', from_share: true },
  { id: 2, partner_id: 1, kind: 'payout', month: '2026-12-01', pay_date: '2027-01-05', amount: 40000, currency: 'USD', from_share: true },
  { id: 3, partner_id: 2, kind: 'payout', month: '2026-12-01', pay_date: '2027-01-05', amount: 60000, currency: 'USD', from_share: true },
  { id: 4, partner_id: 1, kind: 'payout', month: '2026-12-01', pay_date: '2027-01-06', amount: 999, currency: 'USD', deleted_at: 'x' },
  { id: 5, partner_id: 1, kind: 'installment', installment_id: 11, month: '2026-12-01', pay_date: '2027-01-07', amount: 500000, currency: 'TRY', from_share: false },
];
const dec = distribution('2026-12', partners, payouts, pf2, rates);
const inv = dec[0], par = dec[1];
ok('прибыль в $: 35 000 ₺ по 35 + 1 000 $ = 2 000 $; доля инвестора 70% = 1 400 $', () => assert.equal(inv.share, 140000));
ok('доля партнёра 30% = 600 $', () => assert.equal(par.share, 60000));
ok('рассрочка 12 000 ₺ вычитается в $ по курсу декабря = 342,86 $', () => assert.equal(inv.deductions[0].usd, 34286));
ok('инвестор: осталось = 1 400 − 342,86 − 400 = 657,14 $ (удалённая и «из общих» не уменьшают)', () => assert.equal(inv.remaining, 140000 - 34286 - 40000));
ok('«из общих денег» видна в списке, но не вычитается', () => { assert.equal(inv.deductions.length, 3); assert.equal(inv.paid, 34286 + 40000); });
ok('партнёр: 600 $ выплачены — остаток 0', () => assert.equal(par.remaining, 0));
ok('первый месяц — переноса нет', () => assert.equal(inv.carry, 0));
const jan = distribution('2027-01', partners, payouts, pf2, rates);
ok('январь: остаток декабря переходит', () => assert.equal(jan[0].carry, 140000 - 34286 - 40000));
ok('январь: доля января 36 000 ₺ / 36 × 70% = 700 $', () => assert.equal(jan[0].share, 70000));
const noRate = distribution('2026-12', partners, [], pf2, []);
ok('нет курса за декабрь — лиры не переведены, месяц в списке «без курса»', () => { assert.deepEqual(noRate[0].missing, ['2026-12']); assert.equal(noRate[0].share, 70000); });
ok('до начала распределения (ноябрь) — ничего', () => { const nov = distribution('2026-11', partners, payouts, pf2, rates); assert.equal(nov[0].share, 0); assert.equal(nov[0].remaining, 0); });
ok('убыток месяца уменьшает остаток', () => { const d = distribution('2026-12', partners, [], () => ({ USD: -100000 }), rates); assert.equal(d[0].remaining, -70000); });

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

// ── Свободная рассрочка (16.12.2026) ──
ok('monthsLeft: месяцы до срока, с округлением вверх', () => {
  assert.equal(monthsLeft('2026-12-16', '2027-10-16'), 10);
  assert.equal(monthsLeft('2026-12-16', '2027-10-20'), 11);
  assert.equal(monthsLeft('2026-12-16', '2026-12-20'), 1);
  assert.equal(monthsLeft('2026-12-16', '2026-12-01'), 0);
});
const FLEX = { id: 50, car_id: 9, kind: 'flexible', total_amount: 4000000, currency: 'USD', down_payment: 0, paid_before_amount: 200000, due_date: '2027-10-16' };
ok('свободная рассрочка: оплачено = взнос + до CRM + платежи любой суммы', () => {
  const pays = [
    { installment_id: 50, kind: 'installment', amount: 200000, currency: 'USD' },
    { installment_id: 50, kind: 'installment', amount: 1000000, currency: 'USD' },
    { installment_id: 50, kind: 'installment', amount: 999, currency: 'USD', deleted_at: '2026-12-01' },
  ];
  const s = installmentSchedule(FLEX, pays, '2026-12-16');
  assert.equal(s.flexible, true);
  assert.equal(s.paidAmount, 1400000);
  assert.equal(s.left, 2600000);
  assert.equal(s.monthsLeft, 10);
  assert.equal(s.perMonth, 260000);
  assert.equal(s.overdue, false);
  assert.deepEqual(s.items, []);
});
ok('свободная рассрочка: просрочка только после срока и с долгом; выплачена — без напоминаний', () => {
  assert.equal(installmentSchedule(FLEX, [], '2027-10-17').overdue, true);
  const paid = [{ installment_id: 50, kind: 'installment', amount: 3800000 }];
  const s = installmentSchedule(FLEX, paid, '2027-11-01');
  assert.equal(s.done, true); assert.equal(s.overdue, false);
  assert.equal(installmentReminders([FLEX], paid, [], '2027-11-01').length, 0);
});
ok('свободная рассрочка: напоминание за 30 дней до срока и после срока', () => {
  assert.equal(installmentReminders([FLEX], [], [], '2027-08-01').length, 0);
  const soon = installmentReminders([FLEX], [], [], '2027-09-20');
  assert.equal(soon.length, 1); assert.equal(soon[0].kind, 'soon'); assert.equal(soon[0].item.amount, 3800000);
  assert.equal(installmentReminders([FLEX], [], [], '2027-10-20')[0].kind, 'late');
});

// ── Сверка с кассой (16.12.2026) ──
const ACC = [{ id: 1, currency: 'USD', opening_balance: 100000, opening_date: '2026-11-01' }, { id: 2, currency: 'TRY', opening_balance: 0, opening_date: '2026-11-01' }];
// аренда 1: 10 дней 01–10.12, 1000 $, оплачено 1000 $ 01.12 → на 05.12 заработано 500 $, аванс 500 $
// аренда 2: 10 дней 01–10.12, 10000 ₺, оплачено 2000 ₺ → на 05.12 заработано 5000 ₺, долг 3000 ₺
const R = [
  { id: 1, issued_at: '2026-12-01', due_at: '2026-12-11', amount: 100000, currency: 'USD', status: 'active' },
  { id: 2, issued_at: '2026-12-01', due_at: '2026-12-11', amount: 1000000, currency: 'TRY', status: 'active' },
  { id: 3, issued_at: '2026-12-01', due_at: '2026-12-11', amount: 500000, currency: 'TRY', status: 'cancelled' },
];
const P = [{ rental_id: 1, amount: 100000, currency: 'USD', paid_at: '2026-12-01', kind: 'rental' }, { rental_id: 2, amount: 200000, currency: 'TRY', paid_at: '2026-12-01', kind: 'rental' }];
const MV = [{ account_id: 1, op_date: '2026-12-01', amount: 100000, source: 'payment' }, { account_id: 2, op_date: '2026-12-01', amount: 200000, source: 'payment' }];
ok('сверка: в кассе − получено заранее = свободные; долги отдельно; отменённые не считаются', () => {
  const c = cashCheck({ accounts: ACC, movements: MV, rentals: R, payments: P }, '2026-12-05');
  assert.deepEqual(c.cash, { USD: 200000, TRY: 200000 });
  assert.deepEqual(c.adv, { USD: 50000 });
  assert.deepEqual(c.free, { USD: 150000, TRY: 200000 });
  assert.deepEqual(c.debts, { TRY: 300000 });
  assert.equal(c.debtCount, 1);
});
ok('сверка: касса с датой открытия позже — не считается', () => {
  const c = cashCheck({ accounts: [...ACC, { id: 3, currency: 'EUR', opening_balance: 5000, opening_date: '2027-01-01' }], movements: [], rentals: [], payments: [] }, '2026-12-05');
  assert.deepEqual(c.cash, { USD: 100000 });
});
ok('sumUsd: лиры по курсу месяца, без курса — в missing', () => {
  const rates = [{ month: '2026-12-01', usd_try: 50 }];
  assert.deepEqual(sumUsd({ USD: 100000, TRY: 500000 }, rates, '2026-12'), { usd: 110000, missing: [] });
  assert.deepEqual(sumUsd({ USD: 100, EUR: 100 }, rates, '2026-12'), { usd: 100, missing: ['EUR'] });
});
