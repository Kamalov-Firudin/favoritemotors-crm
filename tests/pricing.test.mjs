// Дни аренды, цена при возврате и продлении, баланс клиента, деньги. Запуск: npm test
import assert from 'node:assert/strict';
import { rentalDays, rentalDaysT, toMinor, fromMinor, clientBalance } from '../src/lib/helpers.js';
import { overageInfo, returnAmountMinor, extendAmount } from '../src/lib/pricing.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };

// ── Деньги ──
ok('toMinor: 120 → 12000', () => assert.equal(toMinor('120'), 12000));
ok('toMinor: запятая 93333,34', () => assert.equal(toMinor('93333,34'), 9333334));
ok('toMinor: 0.1+0.2 не даёт копеечной ошибки', () => assert.equal(toMinor('19.99'), 1999));
ok('toMinor: мусор → 0', () => assert.equal(toMinor('abc'), 0));
ok('fromMinor: 9333334 → "93333.34"', () => assert.equal(fromMinor(9333334), '93333.34'));

// ── Дни ──
ok('по датам: 01.09 → 03.09 = 2 дня', () => assert.equal(rentalDays('2026-09-01', '2026-09-03'), 2));
ok('тот же день = 1', () => assert.equal(rentalDays('2026-09-01', '2026-09-01'), 1));
ok('по времени: №165 10.11 12:00 → 02.12 14:00 = 23', () => assert.equal(rentalDaysT('2026-11-10', '12:00', '2026-12-02', '14:00'), 23));
ok('льготный час: +59 мин не добавляет день', () => assert.equal(rentalDaysT('2026-11-10', '12:00', '2026-11-12', '12:59'), 2));
ok('+61 мин добавляет день', () => assert.equal(rentalDaysT('2026-11-10', '12:00', '2026-11-12', '13:01'), 3));
ok('через смену месяца и года', () => assert.equal(rentalDays('2026-12-30', '2027-01-02'), 3));
ok('без времени возврата — по датам', () => assert.equal(rentalDaysT('2026-11-10', '12:00', '2026-11-12', ''), 2));

// ── Возврат ──
const daily = { issued_at: '2026-12-01', pickup_time: '10:00', due_at: '2026-12-11', return_time: '10:00', daily_price: 5000, amount: 50000 };
ok('посуточно: вернул вовремя = 10 × 50', () => assert.equal(returnAmountMinor(daily, '2026-12-11', '', '10:00'), 50000));
ok('посуточно: вернул на 3 дня раньше = 7 × 50', () => assert.equal(returnAmountMinor(daily, '2026-12-08', '', '10:00'), 35000));
ok('посуточно: опоздал на 2 часа = +1 день', () => assert.equal(returnAmountMinor(daily, '2026-12-11', '', '12:00'), 55000));
ok('доплата прибавляется', () => assert.equal(returnAmountMinor({ ...daily, extra_fee: 2000 }, '2026-12-11', '', '10:00'), 52000));
const period = { issued_at: '2026-12-01', due_at: '2026-12-31', rental_price: 3000000, amount: 3000000 };
ok('цена за срок: вернул в срок = вся сумма', () => assert.equal(returnAmountMinor(period, '2026-12-31', '', ''), 3000000));
ok('цена за срок: вернул через 15 из 30 дней = половина', () => assert.equal(returnAmountMinor(period, '2026-12-16', '', ''), 1500000));
ok('без цены за день и за срок — сумма как есть', () => assert.equal(returnAmountMinor({ issued_at: '2026-12-01', amount: 12000 }, '2026-12-05', '', ''), 12000));

// ── Перепробег ──
const km = { ...daily, km_limit: 200, over_km_price: 100, km_out: 10000 };
ok('пробег в лимите — доплаты нет', () => assert.equal(overageInfo(km, '2026-12-11', '12000', '10:00').charge, 0));
ok('перепробег 150 км × 1 = 150', () => assert.equal(overageInfo(km, '2026-12-11', '12 150', '10:00').charge, 15000));
ok('перепробег входит в сумму возврата', () => assert.equal(returnAmountMinor(km, '2026-12-11', '12150', '10:00'), 65000));
ok('пробег не введён — расчёта нет', () => assert.equal(overageInfo(km, '2026-12-11', '', '10:00'), null));

// ── Продление ──
ok('посуточно: продлил на 5 дней = 15 × 50', () => assert.equal(extendAmount(daily, '2026-12-16').amount, 75000));
const ext = extendAmount(period, '2027-01-15');
ok('цена за срок: продлил 30 → 45 дней = ×1.5', () => assert.equal(ext.amount, 4500000));
ok('цена за срок меняется вместе со сроком (нет фантомной переплаты)', () => assert.equal(ext.rental_price, 4500000));
ok('продление, потом возврат в новый срок = новая сумма', () => assert.equal(returnAmountMinor({ ...period, due_at: '2027-01-15', ...ext }, '2027-01-15', '', ''), 4500000));
ok('продление с доплатой: доплата не умножается', () => assert.equal(extendAmount({ ...period, extra_fee: 10000 }, '2027-01-15').amount, 4510000));

// ── Баланс клиента ──
const rs = [
  { id: 1, client_id: 7, status: 'completed', amount: 12000, paid: 0, currency: 'USD' },
  { id: 2, client_id: 7, status: 'cancelled', amount: 63000, paid: 0, currency: 'USD' },
  { id: 3, client_id: 7, status: 'reserved', amount: 50000, paid: 0, currency: 'USD' },
  { id: 4, client_id: 7, status: 'active', amount: 100000, paid: 130000, currency: 'TRY' },
  { id: 5, client_id: 8, status: 'completed', amount: 999, paid: 0, currency: 'USD' },
];
ok('баланс: долг только по завершённым/выданным, без отмен и броней', () => assert.deepEqual(clientBalance(rs, 7), { USD: 12000, TRY: -30000 }));
ok('баланс: исключить редактируемую аренду', () => assert.deepEqual(clientBalance(rs, 7, 1), { TRY: -30000 }));
ok('баланс: чужие аренды не считаются', () => assert.deepEqual(clientBalance(rs, 8), { USD: 999 }));

console.log(`\nИтого проверок: ${n}`);

// ── Проданные машины (15.12.2026) ──
import { isCarInService } from '../src/lib/helpers.js';
ok('свободная и на ремонте — в работе', () => { assert.equal(isCarInService({ status: 'free' }), true); assert.equal(isCarInService({ status: 'maintenance' }), true); });
ok('проданная и скрытая — не в работе', () => { assert.equal(isCarInService({ status: 'sold' }), false); assert.equal(isCarInService({ status: 'hidden' }), false); });
console.log(`Итого проверок: ${n}`);
