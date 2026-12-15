// Курсы по месяцам и окупаемость с курсом. Запуск: npm test
import assert from 'node:assert/strict';
import { rateFor, convert, parseTcmb, monthAverage } from '../src/lib/fx.js';
import { payback } from '../src/lib/reports.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('✓', name); };
const rates = [
  { month: '2026-10-01', usd_try: 34, eur_try: 37 },
  { month: '2026-11-01', usd_try: 35, eur_try: 38 },
];
ok('1 $ в ноябре = 35 ₺', () => assert.equal(rateFor(rates, '2026-11', 'USD', 'TRY'), 35));
ok('35 000 ₺ в ноябре = 1 000 $', () => assert.equal(convert(rates, '2026-11', 3500000, 'TRY', 'USD'), 100000));
ok('та же сумма в октябре по курсу октября (34)', () => assert.equal(convert(rates, '2026-10', 3400000, 'TRY', 'USD'), 100000));
ok('$ → € через лиру', () => assert.equal(convert(rates, '2026-11', 3800000, 'USD', 'EUR'), 3500000));
ok('нет курса за месяц — null', () => assert.equal(convert(rates, '2026-12', 100, 'TRY', 'USD'), null));
ok('одна валюта — без курса', () => assert.equal(convert([], '2026-12', 777, 'USD', 'USD'), 777));

const xml = `<?xml version="1.0" encoding="UTF-8"?><Tarih_Date Tarih="13.11.2026" Date="11/13/2026">
<Currency CrossOrder="0" Kod="USD" CurrencyCode="USD"><Unit>1</Unit><Isim>ABD DOLARI</Isim><ForexBuying>34.9</ForexBuying><ForexSelling>35.1</ForexSelling></Currency>
<Currency CrossOrder="9" Kod="EUR" CurrencyCode="EUR"><Unit>1</Unit><Isim>EURO</Isim><ForexBuying>37.9</ForexBuying><ForexSelling>38.1</ForexSelling></Currency>
<Currency CrossOrder="1" Kod="JPY" CurrencyCode="JPY"><Unit>100</Unit><ForexSelling>23.5</ForexSelling></Currency></Tarih_Date>`;
ok('XML ЦБ: берём курс продажи USD и EUR', () => assert.deepEqual(parseTcmb(xml), { USD: 35.1, EUR: 38.1 }));
ok('средний курс месяца', () => assert.deepEqual(monthAverage([{ USD: 35, EUR: 38 }, { USD: 36, EUR: 39 }]), { usd_try: 35.5, eur_try: 38.5, days: 2 }));

// окупаемость: куплена за 2 000 $, сдаётся в лирах по 35 000 ₺ в октябре и ноябре
const car = { id: 1, status: 'free', purchase_date: '2026-10-01', purchase_price: 200000, purchase_currency: 'USD' };
const data = {
  rentals: [
    { id: 1, car_id: 1, status: 'completed', issued_at: '2026-10-01', due_at: '2026-10-31', amount: 3400000, paid: 3400000, currency: 'TRY' },
    { id: 2, car_id: 1, status: 'completed', issued_at: '2026-11-01', due_at: '2026-12-01', amount: 3500000, paid: 3500000, currency: 'TRY' },
  ],
  cars: [car], carExpenses: [], officeExpenses: [],
};
const p1 = payback(data, car, '2026-12-15', rates);
ok('окупаемость: октябрь 34 000 ₺ / 34 + ноябрь 35 000 ₺ / 35 = 2 000 $ → окупилась', () => { assert.equal(p1.profit, 200000); assert.equal(p1.left, 0); assert.equal(p1.pct, 1); });
const p2 = payback(data, car, '2026-12-15', rates.slice(0, 1));
ok('нет курса за ноябрь — ноябрь отдельно, месяц в списке «без курса»', () => { assert.equal(p2.profit, 100000); assert.deepEqual(p2.missingMonths, ['2026-11']); assert.equal(p2.other.TRY.earned, 3500000); });
const p3 = payback(data, car, '2026-12-15');
ok('без курсов вообще — как раньше: только валюта покупки', () => { assert.equal(p3.profit, 0); assert.equal(p3.other.TRY.earned, 6900000); });
console.log(`\nИтого проверок: ${n}`);

// ── «≈ всего» по курсу месяца (15.12.2026) ──
import { toTarget } from '../src/lib/fx.js';
import { profitByMonth } from '../src/lib/reports.js';
ok('≈ всего в ₺: 25 800 ₺ + 210 $ по 35 = 33 150 ₺', () => assert.deepEqual(toTarget({ TRY: 2580000, USD: 21000 }, rates, '2026-11', 'TRY'), { total: 3315000, parts: { TRY: 2580000, USD: 735000 }, missing: [] }));
ok('≈ всего в $: 35 000 ₺ по 35 = 1 000 $', () => assert.equal(toTarget({ TRY: 3500000 }, rates, '2026-11', 'USD').total, 100000));
ok('нет курса: $ не входит, помечен', () => { const r = toTarget({ TRY: 100, USD: 50 }, rates, '2026-12', 'TRY'); assert.equal(r.total, 100); assert.deepEqual(r.missing, ['USD']); });
ok('убыток в одной валюте уменьшает итог', () => assert.equal(toTarget({ TRY: -1200000, USD: 21000 }, rates, '2026-11', 'TRY').total, -465000));
const pm = profitByMonth(data, '2026-10-01', '2026-11-30', '2026-12-15', 1);
ok('прибыль машины по месяцам периода: 2 месяца', () => { assert.equal(pm.length, 2); assert.equal(pm[0].profit.TRY, 3400000); assert.equal(pm[1].profit.TRY, 3500000); });
console.log(`Итого проверок: ${n}`);
