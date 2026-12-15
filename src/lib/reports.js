// src/lib/reports.js — расчёты раздела «Отчёты» (макет v1, 15.12.2026). Чистые функции, покрыты тестами.
//
// Правила (решение владельца 15.12.2026):
//   • Заработано — сумма аренды, разделённая по дням аренды (как в Кассе), только выданные/завершённые.
//   • «Из них не оплачено» — оплата покрывает дни аренды по порядку; неоплаченные дни периода — долг.
//   • Расходы машин — по дате расхода; расходы офиса — только в общем итоге.
//   • Валюты не складываются. Продажа машины (деньги инвестора) и залоги не входят.
//   • Период, который ещё идёт, считается по сегодняшний день включительно.
import { countsAsDebt } from './debt.js';
import { earnedThrough, earnedBetween, rentalDaysIn, rentalTotalDays, isoAdd } from './cash.js';

export const CURS = ['USD', 'EUR', 'TRY'];
const add = (o, cur, v) => { if (v) o[cur] = (o[cur] || 0) + v; };
const dayCount = (a, b) => (a > b ? 0 : Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1);
const maxIso = (a, b) => (a > b ? a : b);
const minIso = (a, b) => (a < b ? a : b);

// Конец периода для расчёта: не позже сегодняшнего дня.
export const effectiveTo = (to, today) => minIso(to, today);

// Сколько дней машина была в парке в периоде: с покупки (если указана) до продажи (если продана).
export function carAvailableDays(car, from, to) {
  if (!car || car.status === 'hidden') return 0;
  const a = car.purchase_date ? maxIso(from, car.purchase_date) : from;
  const b = car.status === 'sold' && car.sold_at ? minIso(to, car.sold_at) : to;
  return dayCount(a, b);
}

// Неоплаченная часть заработанного в [from, to]: оплата закрывает дни по порядку.
export function unpaidBetween(r, from, to) {
  const paid = Math.min(Number(r.paid) || 0, Number(r.amount) || 0);
  const before = earnedThrough(r, isoAdd(from, -1));
  return Math.max(0, earnedThrough(r, to) - Math.max(paid, before));
}

const inRange = (d, from, to) => d && d >= from && d <= to;
const live = (list) => (list || []).filter((x) => !x.deleted_at);

// Одна машина (или весь парк при carId == null) за период.
function rentalPart(rentals, from, to, carId) {
  const earned = {}, unpaid = {};
  let daysRented = 0;
  const rows = [];
  for (const r of rentals) {
    if (!countsAsDebt(r)) continue;
    if (carId != null && r.car_id !== carId) continue;
    const days = rentalDaysIn(r, from, to);
    if (!days) continue;
    const e = earnedBetween(r, from, to);
    const u = unpaidBetween(r, from, to);
    add(earned, r.currency, e); add(unpaid, r.currency, u);
    daysRented += days;
    rows.push({ rental: r, days, earned: e, unpaid: u, totalDays: rentalTotalDays(r) });
  }
  rows.sort((a, b) => (a.rental.issued_at < b.rental.issued_at ? -1 : 1));
  return { earned, unpaid, daysRented, rows };
}

function expensePart(list, from, to, carId) {
  const total = {}, byCat = {};
  for (const x of live(list)) {
    if (carId != null && x.car_id !== carId) continue;
    if (!inRange(x.date, from, to)) continue;
    const amt = Number(x.amount) || 0;
    add(total, x.currency, amt);
    const k = x.category || 'Прочее';
    byCat[k] ||= {}; add(byCat[k], x.currency, amt);
  }
  return { total, byCat };
}

const minus = (a, b) => { const o = {}; for (const c of CURS) if (a[c] || b[c]) o[c] = (a[c] || 0) - (b[c] || 0); return o; };

// Итог за период (весь парк или одна машина).
export function summary({ rentals, cars, carExpenses, officeExpenses }, from, toRaw, today, carId = null) {
  const to = effectiveTo(toRaw, today);
  const rp = rentalPart(rentals, from, to, carId);
  const ce = expensePart(carExpenses, from, to, carId);
  const oe = carId == null ? expensePart(officeExpenses, from, to, null) : { total: {}, byCat: {} };
  const carProfit = minus(rp.earned, ce.total);
  const total = minus(carProfit, oe.total);
  const carList = (cars || []).filter((c) => carId == null || c.id === carId);
  const daysAvailable = carList.reduce((s, c) => s + carAvailableDays(c, from, to), 0);
  const n = rp.rows.length;
  return {
    from, to,
    earned: rp.earned, unpaid: rp.unpaid, carExpenses: ce.total, carProfit, officeExpenses: oe.total, total,
    daysRented: rp.daysRented, daysAvailable,
    load: daysAvailable ? rp.daysRented / daysAvailable : 0,
    rentalsCount: n,
    avgLength: n ? rp.rows.reduce((s, x) => s + x.totalDays, 0) / n : 0,
    rentalRows: rp.rows,
    unpaidRows: rp.rows.filter((x) => x.unpaid > 0),
    carExpensesByCat: ce.byCat,
  };
}

// Таблица «По машинам». Проданные — только если были в парке в этом периоде.
export function byCar(data, from, toRaw, today) {
  const to = effectiveTo(toRaw, today);
  const out = [];
  for (const car of data.cars || []) {
    if (car.status === 'hidden') continue;
    const avail = carAvailableDays(car, from, to);
    if (!avail) continue;
    const s = summary(data, from, to, today, car.id);
    const perDay = {};
    for (const c of Object.keys(s.earned)) perDay[c] = s.daysRented ? Math.round(s.earned[c] / s.daysRented) : 0;
    out.push({ car, days: s.daysRented, avail, load: s.load, earned: s.earned, expenses: s.carExpenses, profit: s.carProfit, unpaid: s.unpaid, perDay, rentalsCount: s.rentalsCount });
  }
  // сортировка: больше загрузка — выше; при равной — по названию
  out.sort((a, b) => (b.load - a.load) || String(a.car.name).localeCompare(String(b.car.name)));
  return out;
}

// Окупаемость машины с даты покупки по сегодня (только в валюте покупки; другие валюты — отдельно).
export function payback(data, car, today) {
  if (!car?.purchase_price || !car.purchase_currency) return null;
  const from = car.purchase_date || '2000-01-01';
  const to = car.status === 'sold' && car.sold_at ? minIso(today, car.sold_at) : today;
  const s = summary(data, from, to, today, car.id);
  const cur = car.purchase_currency;
  const profit = (s.earned[cur] || 0) - (s.carExpenses[cur] || 0);
  const price = Number(car.purchase_price);
  const other = {};
  for (const c of CURS) if (c !== cur && ((s.earned[c] || 0) || (s.carExpenses[c] || 0))) other[c] = { earned: s.earned[c] || 0, expenses: s.carExpenses[c] || 0 };
  return { currency: cur, price, profit, left: Math.max(0, price - profit), pct: price ? Math.min(1, Math.max(0, profit / price)) : 0, other, since: car.purchase_date };
}

// Месяцы: [{ ym, from, to, earned, carExpenses, officeExpenses, total, load, current }]
export function monthsBack(today, n = 12) {
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const list = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const from = d.toISOString().slice(0, 10);
    const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    list.push({ ym: from.slice(0, 7), from, to });
  }
  return list;
}
export function monthly(data, today, n = 12, carId = null) {
  return monthsBack(today, n).map((mo) => {
    const s = summary(data, mo.from, mo.to, today, carId);
    return { ...mo, earned: s.earned, carExpenses: s.carExpenses, officeExpenses: s.officeExpenses, total: carId == null ? s.total : s.carProfit, load: s.load, current: mo.to >= today };
  }).filter((mo) => mo.from <= today);
}

// Расходы по статьям за период: машины и офис вместе, с пометкой источника.
export function expenseCategories({ carExpenses, officeExpenses }, from, toRaw, today, carId = null) {
  const to = effectiveTo(toRaw, today);
  const rows = {};
  const put = (list, kind) => {
    for (const x of live(list)) {
      if (carId != null && (kind !== 'car' || x.car_id !== carId)) continue;
      if (!inRange(x.date, from, to)) continue;
      const k = `${kind}:${x.category || 'Прочее'}`;
      rows[k] ||= { kind, category: x.category || 'Прочее', sums: {} };
      add(rows[k].sums, x.currency, Number(x.amount) || 0);
    }
  };
  put(carExpenses, 'car');
  if (carId == null) put(officeExpenses, 'office');
  return Object.values(rows);
}

// Брони вперёд: выданные и забронированные аренды по дням, которые ещё впереди (с завтрашнего дня).
export function forward({ rentals }, today, months = 3, carId = null) {
  const start = isoAdd(today, 1);
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const res = [];
  for (let i = 0; i < months; i++) {
    const f = new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 10);
    const t = new Date(Date.UTC(y, m + i, 0)).toISOString().slice(0, 10);
    const from = maxIso(f, start);
    if (from > t) continue;
    const sums = {}; let days = 0;
    for (const r of rentals || []) {
      if (r.deleted_at || (r.status !== 'active' && r.status !== 'reserved')) continue;
      if (carId != null && r.car_id !== carId) continue;
      const d = rentalDaysIn(r, from, t);
      if (!d) continue;
      days += d; add(sums, r.currency, earnedBetween(r, from, t));
    }
    res.push({ ym: f.slice(0, 7), from, to: t, partial: i === 0, sums, days });
  }
  return res;
}
