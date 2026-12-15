// Отчёты: итог, по машинам, машина, окупаемость, месяцы, статьи, брони вперёд. Запуск: npm test
import assert from 'node:assert/strict';
import { summary, byCar, payback, monthly, expenseCategories, forward, unpaidBetween, carAvailableDays } from '../src/lib/reports.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };
const T = '2026-12-15';
const cars = [
  { id: 1, name: 'MEGAN', status: 'free', purchase_date: '2025-01-01', purchase_price: 1500000, purchase_currency: 'USD' },
  { id: 2, name: 'I20', status: 'free' },
  { id: 3, name: 'FIORINO', status: 'sold', sold_at: '2026-11-10' },
  { id: 4, name: 'X', status: 'hidden' },
];
const rentals = [
  // 25.11–25.12, 30 дней, 30 000 ₺, оплачено 20 000
  { id: 182, car_id: 1, status: 'active', issued_at: '2026-11-25', due_at: '2026-12-25', amount: 3000000, paid: 2000000, currency: 'TRY' },
  // 01.11–08.11, 7 дней × 30 $, оплачено полностью
  { id: 177, car_id: 2, status: 'completed', issued_at: '2026-11-01', due_at: '2026-11-08', amount: 21000, paid: 21000, currency: 'USD' },
  // отменённая и бронь — в «заработано» не входят
  { id: 99, car_id: 2, status: 'cancelled', issued_at: '2026-11-15', due_at: '2026-11-20', amount: 50000, paid: 0, currency: 'USD' },
  { id: 300, car_id: 2, status: 'reserved', issued_at: '2026-12-20', due_at: '2027-01-05', amount: 160000, paid: 0, currency: 'TRY' },
  // проданная: 01.11–05.11, 4 дня
  { id: 150, car_id: 3, status: 'completed', issued_at: '2026-11-01', due_at: '2026-11-05', amount: 400000, paid: 400000, currency: 'TRY' },
];
const carExpenses = [
  { car_id: 1, date: '2026-11-20', amount: 420000, currency: 'TRY', category: 'Ремонт' },
  { car_id: 2, date: '2026-11-03', amount: 750000, currency: 'TRY', category: 'Шины' },
  { car_id: 2, date: '2026-10-03', amount: 10000, currency: 'TRY', category: 'ТО' },               // другой месяц
  { car_id: 1, date: '2026-11-21', amount: 99900, currency: 'TRY', category: 'ТО', deleted_at: 'x' }, // удалён
];
const officeExpenses = [{ date: '2026-11-01', amount: 3000000, currency: 'TRY', category: 'Аренда' }];
const D = { rentals, cars, carExpenses, officeExpenses };
const nov = summary(D, '2026-11-01', '2026-11-30', T);

ok('заработано в ноябре: Megan 6 дней из 30 = 6 000 ₺ + FIORINO 4 000 ₺', () => assert.equal(nov.earned.TRY, 600000 + 400000));
ok('заработано в $: i20 210 $, отмена не считается', () => assert.equal(nov.earned.USD, 21000));
ok('расходы машин: 4 200 + 7 500 ₺ (без другого месяца и удалённых)', () => assert.equal(nov.carExpenses.TRY, 1170000));
ok('прибыль машин ₺ = 10 000 − 11 700', () => assert.equal(nov.carProfit.TRY, -170000));
ok('расходы офиса — только в общем итоге', () => { assert.equal(nov.officeExpenses.TRY, 3000000); assert.equal(nov.total.TRY, -3170000); });
ok('валюты не складываются: прибыль $ отдельно', () => assert.equal(nov.total.USD, 21000));
ok('дней в аренде: 6 + 7 + 4 = 17', () => assert.equal(nov.daysRented, 17));
ok('дней в парке: Megan 30 + i20 30 + FIORINO до продажи 10', () => assert.equal(nov.daysAvailable, 70));
ok('аренд за период: 3', () => assert.equal(nov.rentalsCount, 3));

ok('не оплачено: оплата закрывает дни по порядку — в ноябре долга нет', () => assert.equal(unpaidBetween(rentals[0], '2026-11-01', '2026-11-30'), 0));
ok('не оплачено в декабре по сегодня (15.12): заработано 21 из 30 дней = 21 000, оплачено 20 000 → 1 000', () => assert.equal(unpaidBetween(rentals[0], '2026-12-01', '2026-12-15'), 100000));
const dec = summary(D, '2026-12-01', '2026-12-31', T);
ok('текущий месяц считается по сегодня: Megan 15 дней = 15 000 ₺', () => assert.equal(dec.earned.TRY, 1500000));
ok('текущий месяц: не оплачено 1 000 ₺, строка в списке долгов', () => { assert.equal(dec.unpaid.TRY, 100000); assert.equal(dec.unpaidRows[0].rental.id, 182); });

const bc = byCar(D, '2026-11-01', '2026-11-30', T);
ok('по машинам: скрытая не показывается, проданная — да (была в парке)', () => assert.deepEqual(bc.map((x) => x.car.id).sort(), [1, 2, 3]));
ok('загрузка i20 = 7/30', () => assert.equal(bc.find((x) => x.car.id === 2).load, 7 / 30));
ok('загрузка FIORINO = 4 дня из 10 до продажи', () => assert.equal(bc.find((x) => x.car.id === 3).load, 0.4));
ok('i20: доход в день 30 $', () => assert.equal(bc.find((x) => x.car.id === 2).perDay.USD, 3000));
ok('после продажи машины в отчёте нет', () => assert.ok(!byCar(D, '2026-12-01', '2026-12-31', T).some((x) => x.car.id === 3)));
ok('машина без даты покупки — в парке весь период', () => assert.equal(carAvailableDays(cars[1], '2026-11-01', '2026-11-30'), 30));
ok('машина куплена в середине месяца — с даты покупки', () => assert.equal(carAvailableDays({ status: 'free', purchase_date: '2026-11-21' }, '2026-11-01', '2026-11-30'), 10));

const pb = payback(D, cars[0], T);
ok('окупаемость Megan в $: доходов в $ нет → осталось вся цена', () => { assert.equal(pb.currency, 'USD'); assert.equal(pb.left, 1500000); });
ok('окупаемость: доходы/расходы в ₺ показаны отдельно, не смешаны', () => assert.equal(pb.other.TRY.earned, 2100000));
ok('окупаемость без цены покупки — нет', () => assert.equal(payback(D, cars[1], T), null));

const mo = monthly(D, T, 3);
ok('по месяцам: 3 месяца, последний — текущий', () => { assert.equal(mo.length, 3); assert.equal(mo[2].ym, '2026-12'); assert.equal(mo[2].current, true); });
ok('по месяцам: ноябрь совпадает с итогом за ноябрь', () => assert.deepEqual(mo[1].total, nov.total));

const cats = expenseCategories(D, '2026-11-01', '2026-11-30', T);
ok('статьи: Ремонт, Шины (машины) и Аренда (офис)', () => assert.deepEqual(cats.map((c) => `${c.kind}:${c.category}`).sort(), ['car:Ремонт', 'car:Шины', 'office:Аренда']));

const fw = forward(D, T, 2);
ok('брони вперёд: декабрь с 16.12 — Megan 9 дней (до 24.12) + бронь i20 12 дней', () => { assert.equal(fw[0].from, '2026-12-16'); assert.equal(fw[0].days, 9 + 12); });
ok('брони вперёд: январь — бронь i20 4 дня', () => { assert.equal(fw[1].ym, '2027-01'); assert.equal(fw[1].days, 4); });
ok('брони вперёд: сумма декабря + января по брони = вся бронь', () => {
  const b = 160000; const dec = fw[0].sums.TRY - (3000000 - Math.round(3000000 * 21 / 30));
  assert.equal(dec + fw[1].sums.TRY, b);
});
console.log(`\nИтого проверок: ${n}`);

// ── Инфографика (15.12.2026) ──
import { carDayStates, fleetAverage } from '../src/lib/reports.js';
{
  const st = carDayStates(D, cars[0], '2026-12-01', '2026-12-31', T);
  ok('дни Megan в декабре: 31 клетка', () => assert.equal(st.length, 31));
  ok('оплачено 20 000 из 30 000 → 20 дней аренды (25.11–14.12) оплачены: 01–14.12 зелёные', () => assert.ok(st.slice(0, 14).every((x) => x.state === 'paid')));
  ok('15.12 — первый неоплаченный день', () => assert.equal(st[14].state, 'unpaid'));
  ok('после сегодня — будущее', () => assert.equal(st[15].state, 'future'));
  const st2 = carDayStates(D, cars[2], '2026-11-01', '2026-11-30', T);
  ok('проданная: после даты продажи — машины нет', () => assert.equal(st2[20].state, 'none'));
  ok('проданная: до продажи и без аренды — стояла', () => assert.equal(st2[7].state, 'free'));
  const fa = fleetAverage(nov, cars, '2026-11-01', '2026-11-30', T);
  ok('в среднем: 17 дней аренды / 3 машины = 6 из 30', () => { assert.equal(fa.carsCount, 3); assert.equal(fa.avgDays, 6); assert.equal(fa.periodDays, 30); });
}
console.log(`Итого проверок: ${n}`);

// ── Начало данных CRM (15.12.2026): дни до первой аренды не считаются простоем ──
import { dataSince } from '../src/lib/reports.js';
{
  ok('данные CRM начинаются с первой выдачи — 01.11.2026', () => assert.equal(dataSince(D), '2026-11-01'));
  const y = summary(D, '2026-01-01', '2026-12-31', T, 2);
  ok('«Этот год» для i20: в парке с 01.11 по 15.12 = 45 дней, а не с 1 января', () => assert.equal(y.daysAvailable, 45));
  ok('без даты начала — как раньше', () => assert.equal(carAvailableDays(cars[1], '2026-01-01', '2026-01-31'), 31));
  ok('с датой начала — январь до запуска CRM не считается', () => assert.equal(carAvailableDays(cars[1], '2026-01-01', '2026-01-31', '2026-06-01'), 0));
  const fa = fleetAverage(y, [cars[1]], '2026-01-01', '2026-12-31', T, '2026-11-01');
  ok('«в среднем из N дней»: N считается с начала данных (45)', () => assert.equal(fa.periodDays, 45));
  const st = carDayStates(D, cars[1], '2026-10-25', '2026-11-02', T);
  ok('полоска дней: до начала данных — «машины не было»', () => { assert.equal(st[0].state, 'none'); assert.equal(st[7].state, 'paid'); });
}
console.log(`Итого проверок: ${n}`);
