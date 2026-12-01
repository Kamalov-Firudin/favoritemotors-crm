import assert from 'node:assert/strict';
// Расчёты «Кассы». Запуск: npm test
import * as C from '../src/lib/cash.js';
let n=0; const ok=(name,f)=>{f();n++;console.log('✓',name)};

// Пример владельца: 15.12 оплатил 50 000 за 15.12–15.01 (31 день)
const r = { id: 1, amount: 5000000, currency: 'TRY', status: 'active', issued_at: '2026-12-15', due_at: '2027-01-15' };
const pay = [{ rental_id: 1, kind: 'rental', paid_at: '2026-12-15', amount: 5000000 }];
ok('заработано в декабре + январе = вся сумма', ()=>assert.equal(C.earnedBetween(r,'2026-12-01','2026-12-31')+C.earnedBetween(r,'2027-01-01','2027-01-31'), 5000000));
ok('декабрь 17 дней из 31', ()=>assert.equal(C.earnedBetween(r,'2026-12-01','2026-12-31'), Math.round(5000000*17/31)));
const adv = C.advanceAt(r, pay, '2026-12-31');
ok('аванс на 31.12 = январская часть', ()=>assert.equal(adv, 5000000-Math.round(5000000*17/31)));
const nx = C.advances([r], pay, '2026-12-31', '2027-01-01', '2027-01-31');
ok('«перешло в январь» = аванс', ()=>assert.equal(nx[0].next, adv));

// Досрочный возврат 30.12: итог пересчитан до 15 дней, возврат денег −25 000
const r2 = { ...r, amount: 2500000, returned_at: '2026-12-30', status: 'completed' };
const pay2 = [...pay, { rental_id: 1, kind: 'rental', paid_at: '2026-12-30', amount: -2500000 }];
ok('после досрочного возврата аванса нет', ()=>assert.equal(C.advanceAt(r2, pay2, '2026-12-31'), 0));
ok('январю ничего не относится', ()=>assert.equal(C.earnedBetween(r2,'2027-01-01','2027-01-31'), 0));
// Возврат денег ещё не сделан, а машина возвращена → переплата не считается авансом
ok('переплата не равна авансу', ()=>assert.equal(C.advanceAt(r2, pay, '2026-12-31'), 0));

// Бронь с предоплатой на январь: весь аванс
const b = { id: 2, amount: 300000, currency: 'USD', status: 'reserved', issued_at: '2027-01-10', due_at: '2027-01-15' };
ok('предоплата брони = аванс', ()=>assert.equal(C.advanceAt(b, [{rental_id:2,kind:'rental',paid_at:'2026-12-20',amount:100000}], '2026-12-31'), 100000));
ok('отменённая — не аванс', ()=>assert.equal(C.advanceAt({...b,status:'cancelled'}, [{rental_id:2,kind:'rental',paid_at:'2026-12-20',amount:100000}], '2026-12-31'), 0));

// Касса: 2 кассы ₺, перевод не меняет общий остаток
const accs = [{id:3,currency:'TRY',opening_balance:4000000,opening_date:'2026-12-01'},{id:4,currency:'TRY',opening_balance:1500000,opening_date:'2026-12-01'},{id:1,currency:'USD',opening_balance:200000,opening_date:'2026-12-01'}];
const mv = [
  {account_id:3,op_date:'2026-12-01',source:'payment',amount:5850000,currency:'TRY',car_id:7,rental_id:152},
  {account_id:3,op_date:'2026-12-02',source:'car_expense',amount:-120000,currency:'TRY',car_id:7,category:'Мойка'},
  {account_id:3,op_date:'2026-12-05',source:'transfer_out',amount:-5000000,currency:'TRY'},
  {account_id:4,op_date:'2026-12-05',source:'transfer_in',amount:5000000,currency:'TRY'},
  {account_id:1,op_date:'2026-12-08',source:'refund',amount:-3000,currency:'USD',car_id:9,rental_id:184},
  {account_id:1,op_date:'2026-12-06',source:'payment',amount:10000,currency:'USD',car_id:9,rental_id:184},
  {account_id:1,op_date:'2027-01-03',source:'payment',amount:99999,currency:'USD',car_id:9,rental_id:184},
];
const k = C.computeKassa(accs, mv, '2026-12-01', '2026-12-31');
ok('₺: 55 000 + 58 500 − 1 200 = 112 300', ()=>assert.equal(k.byCurrency.TRY.end, 5500000+5850000-120000));
ok('₺: перевод в сумме 0', ()=>assert.equal(k.byCurrency.TRY.transfers, 0));
ok('$: поступления за вычетом возврата = 70', ()=>assert.equal(k.byCurrency.USD.receipts, 7000));
ok('$: январский платёж не в декабре', ()=>assert.equal(k.byCurrency.USD.end, 207000));
const kJan = C.computeKassa(accs, mv, '2027-01-01', '2027-01-31');
ok('январь: начало = конец декабря', ()=>assert.equal(kJan.byCurrency.TRY.start, k.byCurrency.TRY.end) || assert.equal(kJan.byCurrency.USD.start, k.byCurrency.USD.end));
ok('январь $: начало = конец декабря', ()=>assert.equal(kJan.byCurrency.USD.start, k.byCurrency.USD.end));

// Старый долг: аренда кончилась до периода
const rc = C.receiptsByCar([{source:'payment',op_date:'2026-12-12',amount:50000,currency:'USD',car_id:5,rental_id:41}], {41:{id:41,amount:50000,currency:'USD',issued_at:'2026-05-05',returned_at:'2026-05-10'}}, '2026-12-01','2026-12-31');
ok('оплата долга за май помечена как старый долг', ()=>assert.equal(rc[5].oldSums.USD, 50000));
ok('месяцы', ()=>{assert.deepEqual(C.monthRange('2026-02'),{from:'2026-02-01',to:'2026-02-28'}); assert.equal(C.shiftMonth('2026-01',-1),'2025-12'); assert.equal(C.shiftMonth('2026-12',1),'2027-01');});
ok('неделя с понедельника', ()=>assert.deepEqual(C.weekRange('2026-12-01'),{from:'2026-11-30',to:'2026-12-06'}));
console.log(`\nВсего проверок: ${n}, все прошли`);
// ── Старый долг по ИДУЩЕЙ аренде (Taliant 156: 23.10–22.12, 1 800 $, ничего не платил до декабря) ──
{
  const t = { id: 156, amount: 180000, currency: 'USD', status: 'active', issued_at: '2026-10-23', due_at: '2026-12-22', car_id: 6 };
  const earnedNov = C.earnedThrough(t, '2026-11-30');
  const m = [{ source: 'payment', kind: 'rental', op_date: '2026-12-01', amount: 90000, currency: 'USD', car_id: 6, rental_id: 156, source_id: 1 }];
  const rc2 = C.receiptsByCar(m, { 156: t }, '2026-12-01', '2026-12-31', []);
  ok('Taliant: 900 $ в декабре — оплата долга за окт–нояб (долг до 01.12 больше 900)', () => { assert.ok(earnedNov > 90000); assert.equal(rc2[6].oldSums.USD, 90000); });
  // второй платёж в декабре: часть ещё старый долг, остаток — уже за декабрь
  const m2 = [...m, { source: 'payment', kind: 'rental', op_date: '2026-12-20', amount: 90000, currency: 'USD', car_id: 6, rental_id: 156, source_id: 2 }];
  const rc3 = C.receiptsByCar(m2, { 156: t }, '2026-12-01', '2026-12-31', []);
  ok('второй платёж делится: старый долг только до суммы, заработанной до 01.12', () => assert.equal(rc3[6].oldSums.USD, earnedNov));
  // аренда началась в декабре — старого долга нет
  const n = { id: 200, amount: 60000, currency: 'USD', status: 'active', issued_at: '2026-12-03', due_at: '2026-12-10', car_id: 7 };
  const rc4 = C.receiptsByCar([{ source: 'payment', kind: 'rental', op_date: '2026-12-03', amount: 60000, currency: 'USD', car_id: 7, rental_id: 200, source_id: 3 }], { 200: n }, '2026-12-01', '2026-12-31', []);
  ok('аренда, начатая в периоде, — не старый долг', () => assert.equal(rc4[7].oldSums.USD, undefined));
  // уже было оплачено до периода — старый долг уменьшается
  const rc5 = C.receiptsByCar(m, { 156: t }, '2026-12-01', '2026-12-31', [{ rental_id: 156, kind: 'rental', paid_at: '2026-11-01', amount: earnedNov }]);
  ok('если за окт–нояб уже заплачено, декабрьский платёж — не старый долг', () => assert.equal(rc5[6].oldSums.USD, undefined));
}
console.log(`Итого проверок: ${n}`);

// ── Поступления по дням (01.12.2026): 15.12 заплатили 30 000 за 15.12–14.01 (31 день) ──
{
  const r2 = { id: 9, amount: 3000000, currency: 'TRY', status: 'active', issued_at: '2026-12-15', due_at: '2027-01-15' };
  const p2 = [{ rental_id: 9, kind: 'rental', paid_at: '2026-12-15', amount: 3000000 }];
  const dec = C.advanceTotals([r2], p2, '2026-12-01', '2026-12-31');
  const decDays = 3000000 - (dec.advEnd.TRY || 0) + (dec.advStart.TRY || 0);
  ok('декабрь по дням = 17/31 от 30 000 (16 452)', () => assert.equal(decDays, Math.round(3000000 * 17 / 31)));
  ok('заранее за январь = 13 548', () => assert.equal(dec.advEnd.TRY, 3000000 - Math.round(3000000 * 17 / 31)));
  const jan = C.advanceTotals([r2], p2, '2027-01-01', '2027-01-31');
  const janDays = 0 - (jan.advEnd.TRY || 0) + (jan.advStart.TRY || 0);
  ok('январь по дням = 13 548 (из декабрьской оплаты)', () => assert.equal(janDays, dec.advEnd.TRY));
  ok('декабрь + январь = вся оплата', () => assert.equal(decDays + janDays, 3000000));
  const fut = C.advances([r2], p2, '2026-12-31', '2027-01-01', '2027-01-31');
  ok('следующий месяц показывает 13 548', () => assert.equal(fut[0].next, dec.advEnd.TRY));
}
console.log(`Итого проверок: ${n}`);

// ── Дни как в цене аренды (№165: 10.11–02.12, 50 $/сутки, 1150 $ = 23 дня) ──
{
  const r3 = { id: 165, amount: 115000, currency: 'USD', status: 'active', issued_at: '2026-11-10', due_at: '2026-12-02', pickup_time: '12:00', return_time: '14:00' };
  ok('23 оплаченных дня', () => assert.equal(C.billedDays('2026-11-10', '12:00', '2026-12-02', '14:00'), 23));
  ok('декабрь = 2 дня × 50 $ = 100 $', () => assert.equal(C.earnedBetween(r3, '2026-12-01', '2026-12-31'), 10000));
  ok('ноябрь = 21 день × 50 $', () => assert.equal(C.earnedBetween(r3, '2026-11-01', '2026-11-30'), 105000));
  ok('без времени — по датам (22 дня)', () => assert.equal(C.billedDays('2026-11-10', null, '2026-12-02', null), 22));
  ok('льготный час: +40 мин не добавляет день', () => assert.equal(C.billedDays('2026-11-10', '12:00', '2026-12-02', '12:40'), 22));
}
console.log(`Итого проверок: ${n}`);

// ── По машинам по дням = строка «Поступления за период» ──
{
  const r4 = { id: 182, car_id: 5, amount: 4000000, currency: 'TRY', status: 'active', issued_at: '2026-11-25', due_at: '2026-12-25' };
  const r5 = { id: 9, car_id: 6, amount: 3000000, currency: 'TRY', status: 'active', issued_at: '2026-12-15', due_at: '2027-01-15' };
  const pays = [
    { id: 1, rental_id: 182, kind: 'rental', paid_at: '2026-11-25', amount: 4000000 },
    { id: 2, rental_id: 9, kind: 'rental', paid_at: '2026-12-15', amount: 3000000 },
  ];
  const mov = [{ op_date: '2026-12-15', source: 'payment', source_id: 2, rental_id: 9, car_id: 6, currency: 'TRY', amount: 3000000, kind: 'rental' }];
  const t = C.advanceTotals([r4, r5], pays, '2026-12-01', '2026-12-31');
  const byCar = C.addAdvanceRows(C.receiptsByCar(mov, { 182: r4, 9: r5 }, '2026-12-01', '2026-12-31', pays), t.startList, t.endList, '2026-12-01', '2026-12-31');
  const total = Object.values(byCar).reduce((s, c) => s + (c.sums.TRY || 0), 0);
  ok('сумма по машинам = поступления за период по дням', () => assert.equal(total, 3000000 - t.advEnd.TRY + t.advStart.TRY));
  ok('Megan: 24 дня декабря из 30 = 32 000', () => assert.equal(byCar[5].sums.TRY, 3200000));
  ok('машина с оплатой 15.12: только декабрьские 17 дней', () => assert.equal(byCar[6].sums.TRY, Math.round(3000000 * 17 / 31)));
}
console.log(`Итого проверок: ${n}`);
