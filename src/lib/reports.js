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
import { convert } from './fx.js';

export const CURS = ['USD', 'EUR', 'TRY'];
const add = (o, cur, v) => { if (v) o[cur] = (o[cur] || 0) + v; };
const dayCount = (a, b) => (a > b ? 0 : Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1);
const maxIso = (a, b) => (a > b ? a : b);
const minIso = (a, b) => (a < b ? a : b);

// Конец периода для расчёта: не позже сегодняшнего дня.
export const effectiveTo = (to, today) => minIso(to, today);

// С какого дня в CRM есть данные: первая выдача машины (CRM запущена в 2026 г., раньше аренд в базе нет).
// Дни до этой даты не считаются ни «в аренде», ни «стояла» — иначе «Этот год» показывал бы ложный простой.
const sinceCache = new WeakMap();
export function dataSince(data) {
  if (!data?.rentals) return null;
  if (sinceCache.has(data.rentals)) return sinceCache.get(data.rentals);
  let d = null;
  for (const r of data.rentals) if (!r.deleted_at && r.issued_at && (!d || r.issued_at < d)) d = r.issued_at;
  sinceCache.set(data.rentals, d);
  return d;
}

// Сколько дней машина была в парке в периоде: с покупки (если указана) и не раньше начала данных CRM,
// до продажи (если продана).
export function carAvailableDays(car, from, to, since = null) {
  if (!car || car.status === 'hidden') return 0;
  let a = car.purchase_date ? maxIso(from, car.purchase_date) : from;
  if (since) a = maxIso(a, since);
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
  const since = dataSince({ rentals });
  const daysAvailable = carList.reduce((s, c) => s + carAvailableDays(c, from, to, since), 0);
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
    const avail = carAvailableDays(car, from, to, dataSince(data));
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

// Окупаемость машины с даты покупки по сегодня в валюте покупки.
// Прибыль в других валютах переводится помесячно по курсу того же месяца (fx_rates, курс ЦБ Турции).
// Если курса за какой-то месяц нет — эта часть остаётся в `other`, а месяц попадает в `missingMonths`.
export function payback(data, car, today, rates = []) {
  if (!car?.purchase_price || !car.purchase_currency) return null;
  const from = car.purchase_date || '2000-01-01';
  const to = car.status === 'sold' && car.sold_at ? minIso(today, car.sold_at) : today;
  const cur = car.purchase_currency;
  const price = Number(car.purchase_price);
  let profit = 0, converted = 0;
  const other = {}, missingMonths = [];
  // помесячно: прибыль машины (заработано − расходы) в каждой валюте
  const start = from < '2000-02-01' ? firstActivity(data, car.id, to) : from;
  for (const mo of monthsBetween(start, to)) {
    const s = summary(data, maxIso(mo.from, from), minIso(mo.to, to), today, car.id);
    for (const c of CURS) {
      const p = (s.earned[c] || 0) - (s.carExpenses[c] || 0);
      if (!p && !s.earned[c] && !s.carExpenses[c]) continue;
      if (c === cur) { profit += p; continue; }
      const v = convert(rates, mo.ym, p, c, cur);
      if (v == null) {
        other[c] ||= { earned: 0, expenses: 0 };
        other[c].earned += s.earned[c] || 0; other[c].expenses += s.carExpenses[c] || 0;
        if (!missingMonths.includes(mo.ym)) missingMonths.push(mo.ym);
      } else { profit += v; converted += v; }
    }
  }
  return { currency: cur, price, profit, converted, left: Math.max(0, price - profit), pct: price ? Math.min(1, Math.max(0, profit / price)) : 0, other, missingMonths, since: car.purchase_date };
}
function firstActivity(data, carId, to) {
  let d = to;
  for (const r of data.rentals || []) if (r.car_id === carId && r.issued_at && r.issued_at < d) d = r.issued_at;
  for (const x of data.carExpenses || []) if (x.car_id === carId && x.date && x.date < d) d = x.date;
  return d;
}
function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  for (;;) {
    const f = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
    if (f > to) break;
    const t = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    out.push({ ym: f.slice(0, 7), from: f, to: t });
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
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

// Дни машины для полоски/календаря: 'paid' — в аренде и оплачен, 'unpaid' — в аренде, не оплачен,
// 'free' — стояла, 'none' — машины ещё/уже не было в парке, 'future' — день ещё не наступил.
// Оплата закрывает дни аренды по порядку (как в «не оплачено»).
export function carDayStates({ rentals }, car, from, to, today) {
  const states = [];
  const since = dataSince({ rentals });
  const inPark = (d) => (!since || d >= since) && (!car.purchase_date || d >= car.purchase_date) && !(car.status === 'sold' && car.sold_at && d > car.sold_at);
  const mine = (rentals || []).filter((r) => r.car_id === car.id && countsAsDebt(r));
  for (let d = from; d <= to; d = isoAdd(d, 1)) {
    if (d > today) { states.push({ date: d, state: 'future' }); continue; }
    if (!inPark(d)) { states.push({ date: d, state: 'none' }); continue; }
    let st = 'free', rid = null;
    for (const r of mine) {
      if (!rentalDaysIn(r, d, d)) continue;
      const paid = Math.min(Number(r.paid) || 0, Number(r.amount) || 0);
      st = earnedThrough(r, d) <= paid ? 'paid' : 'unpaid';
      rid = r.id;
      break;
    }
    states.push({ date: d, state: st, rentalId: rid });
  }
  return states;
}

// «В среднем каждая машина была в аренде X дней из N» — понятная замена «272 / 390».
export function fleetAverage(s, cars, from, toRaw, today, since = null) {
  const to = effectiveTo(toRaw, today);
  const start = since ? maxIso(from, since) : from;
  const periodDays = dayCount(start, to);
  const count = (cars || []).filter((c) => carAvailableDays(c, from, to, since) > 0).length;
  return { periodDays, carsCount: count, avgDays: count ? Math.round(s.daysRented / count) : 0 };
}

// Прибыль периода по месяцам (для «≈ всего» по курсам месяцев): [{ ym, profit: {cur: сумма} }].
// Парк — общая прибыль (с офисом), машина — прибыль машины.
export function profitByMonth(data, from, toRaw, today, carId = null) {
  const to = effectiveTo(toRaw, today);
  return monthsBetween(from, to).map((mo) => {
    const s = summary(data, maxIso(mo.from, from), minIso(mo.to, to), today, carId);
    return { ym: mo.ym, profit: carId == null ? s.total : s.carProfit };
  });
}
