// Проверка единого правила долга. Запуск: node tests/debt.test.mjs
// 1) правило rentalDebt / countsAsDebt; 2) Касса не считает отменённые/брони/удалённые;
// 3) сторож: ни один экран не считает «сумма − оплачено» сам, мимо src/lib/debt.js.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rentalDebt, countsAsDebt } from '../src/lib/debt.js';
import { debtByCar } from '../src/lib/cash.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };
const R = (status, amount, paid, extra = {}) => ({ id: 1, car_id: 7, currency: 'USD', status, amount, paid, ...extra });

ok('отменена без оплаты — долга нет (№91, №99)', () => assert.deepEqual(rentalDebt(R('cancelled', 63000, 0)), { type: 'none', value: 0 }));
ok('отменена с предоплатой — к возврату', () => assert.deepEqual(rentalDebt(R('cancelled', 63000, 10000)), { type: 'refund_prepay', value: 10000 }));
ok('завершена без оплаты — долг (№86)', () => assert.deepEqual(rentalDebt(R('completed', 12000, 0)), { type: 'debt', value: 12000 }));
ok('завершена с переплатой — переплата', () => assert.deepEqual(rentalDebt(R('completed', 12000, 15000)), { type: 'credit', value: 3000 }));
ok('выдана, оплачено полностью — ничего', () => assert.deepEqual(rentalDebt(R('active', 12000, 12000)), { type: 'none', value: 0 }));
ok('бронь без оплаты — не долг', () => assert.equal(rentalDebt(R('reserved', 12000, 0)).type, 'unpaid_booking'));
ok('удалённая — ничего', () => assert.equal(rentalDebt(R('completed', 12000, 0, { deleted_at: '2026-12-01' })).type, 'none'));
ok('в долги идут только выданные и завершённые', () => {
  assert.equal(countsAsDebt(R('active', 1, 0)), true);
  assert.equal(countsAsDebt(R('completed', 1, 0)), true);
  for (const s of ['reserved', 'cancelled']) assert.equal(countsAsDebt(R(s, 1, 0)), false);
});
ok('Касса: долг по машине без отменённых, броней и удалённых', () => {
  const d = debtByCar([
    R('completed', 12000, 0),
    R('cancelled', 63000, 0), R('cancelled', 300000, 0, { currency: 'TRY' }),
    R('reserved', 50000, 0), R('completed', 99900, 0, { deleted_at: '2026-12-01' }),
  ]);
  assert.deepEqual(d, { 7: { USD: 12000 } });
});

// Сторож: формулу «amount − paid» по аренде можно писать только в разрешённых местах.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const ALLOWED = new Set(['lib/debt.js', 'lib/cash.js', 'App.jsx', 'views/Finances.jsx', 'views/ClientCard.jsx', 'views/PaymentsPanel.jsx']);
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
ok('сторож: новый экран не считает долг вручную', () => {
  const bad = [];
  for (const f of walk(root).filter((f) => /\.(jsx?|mjs)$/.test(f))) {
    const rel = f.slice(root.length + 1).replace(/\\/g, '/');
    if (ALLOWED.has(rel)) continue;
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/amount\W{0,12}\s*-\s*Number\(\s*\w+\.paid/.test(line) || /\.amount\)\s*-\s*Number\(\w+\.paid\)/.test(line)) bad.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, [], 'Долг считается мимо src/lib/debt.js: ' + bad.join(', ') + ' — используйте rentalDebt()/countsAsDebt()');
});
console.log(`\nИтого проверок: ${n}`);
