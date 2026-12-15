// Плитки автопарка «В аренде / Свободно» и их списки. Запуск: npm test
import assert from 'node:assert/strict';
import { fleetStatus } from '../src/lib/fleet.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };
const T = '2026-12-15';
const cars = [
  { id: 1, name: 'A', status: 'free' }, { id: 2, name: 'B', status: 'free' }, { id: 3, name: 'C', status: 'free' },
  { id: 4, name: 'D', status: 'maintenance' }, { id: 5, name: 'E', status: 'sold' }, { id: 6, name: 'F', status: 'hidden' },
];
const rentals = [
  { id: 10, car_id: 1, status: 'active', issued_at: '2026-12-10', due_at: '2026-12-20' },
  { id: 11, car_id: 1, status: 'active', issued_at: '2026-12-12', due_at: '2026-12-13' },        // ошибочная вторая активная
  { id: 12, car_id: 2, status: 'reserved', issued_at: '2026-12-20', due_at: '2026-12-25' },
  { id: 13, car_id: 2, status: 'reserved', issued_at: '2026-12-18', due_at: '2026-12-19' },
  { id: 14, car_id: 3, status: 'active', issued_at: '2026-12-01', due_at: '2026-12-12' },        // просрочена
  { id: 15, car_id: 5, status: 'active', issued_at: '2026-12-01', due_at: '2026-12-30' },        // проданная — не считается
  { id: 16, car_id: 2, status: 'completed', issued_at: '2026-12-01', due_at: '2026-12-05' },
  { id: 17, car_id: 2, status: 'active', issued_at: '2026-12-01', due_at: '2026-12-30', deleted_at: '2026-12-02' },
];
const f = fleetStatus(cars, rentals, T);
ok('всего — только машины в работе (без проданных и скрытых)', () => assert.equal(f.total, 4));
ok('две активные аренды одной машины = одна машина в аренде', () => assert.equal(f.out.filter((o) => o.car.id === 1).length, 1));
ok('в аренде: A и C', () => assert.deepEqual(f.out.map((o) => o.car.id).sort(), [1, 3]));
ok('просрочка 3 дня у C, она первой в списке', () => { assert.equal(f.out[0].car.id, 3); assert.equal(f.out[0].overdueDays, 3); });
ok('свободна только B (D на ремонте)', () => assert.deepEqual(f.free.map((x) => x.car.id), [2]));
ok('ближайшая бронь B — 18.12, свободна 3 дня', () => { assert.equal(f.free[0].next.id, 13); assert.equal(f.free[0].freeDays, 3); });
ok('на ремонте — D', () => assert.deepEqual(f.maintenance.map((m) => m.car.id), [4]));
ok('цифры плиток сходятся: в аренде + свободно + ремонт = всего', () => assert.equal(f.out.length + f.free.length + f.maintenance.length, f.total));
ok('удалённая аренда не делает машину занятой', () => assert.ok(!f.out.some((o) => o.rental.id === 17)));
ok('без броней — свободна без ограничения, первой в списке', () => {
  const g = fleetStatus([{ id: 1, name: 'Z', status: 'free' }, { id: 2, name: 'A', status: 'free' }], [{ id: 1, car_id: 2, status: 'reserved', issued_at: '2026-12-16' }], T);
  assert.equal(g.free[0].car.id, 1); assert.equal(g.free[0].freeDays, null); assert.equal(g.free[1].freeDays, 1);
});
ok('бронь сегодня — 0 дней', () => assert.equal(fleetStatus([{ id: 1, name: 'A', status: 'free' }], [{ id: 1, car_id: 1, status: 'reserved', issued_at: T }], T).free[0].freeDays, 0));
console.log(`\nИтого проверок: ${n}`);
