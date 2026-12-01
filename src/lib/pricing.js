// src/lib/pricing.js — расчёт суммы аренды при возврате и продлении (чистые функции, покрыты тестами).
// Перенесено из Rentals.jsx без изменения логики. Деньги — в минорных единицах (×100).
import { rentalDaysT } from './helpers.js';

const parseKm = (v) => parseInt(String(v ?? '').replace(/\s/g, ''), 10);

// Перепробег: пробег − (лимит/день × дни), доплата = перепробег × цена за км.
export function overageInfo(r, dateStr, kmInStr, retTime) {
  const kmIn = parseKm(kmInStr);
  if (!r.km_limit || !r.over_km_price || r.km_out == null || !Number.isFinite(kmIn)) return null;
  const days = rentalDaysT(r.issued_at, r.pickup_time, dateStr, retTime);
  const allowance = r.km_limit * days;
  const dist = kmIn - r.km_out;
  const over = Math.max(0, dist - allowance);
  return { days, allowance, dist, over, charge: over * r.over_km_price };
}

// Сумма при возврате по факту: дни × цена + доплата + перепробег. Возвращает минорные единицы.
export function returnAmountMinor(r, dateStr, kmInStr, retTime) {
  const over = overageInfo(r, dateStr, kmInStr, retTime)?.charge || 0;
  const actualDays = rentalDaysT(r.issued_at, r.pickup_time, dateStr, retTime);
  if (r.rental_price) {
    const plannedDays = rentalDaysT(r.issued_at, r.pickup_time, r.due_at || dateStr, r.return_time);
    const base = plannedDays > 0 ? Math.round(r.rental_price * actualDays / plannedDays) : r.rental_price;
    return base + (r.extra_fee || 0) + over;
  }
  if (r.daily_price) return r.daily_price * actualDays + (r.extra_fee || 0) + over;
  return Number(r.amount) + over;
}

// Продление: новая сумма и новая цена за срок. Цена за срок меняется вместе со сроком,
// иначе при возврате «цена × факт / план» откатывал бы итог к старой сумме (фантомная переплата).
export function extendAmount(r, newDue) {
  let amount = r.amount;
  let rental_price = r.rental_price;
  if (r.rental_price && r.due_at) {
    const oldDays = rentalDaysT(r.issued_at, r.pickup_time, r.due_at, r.return_time);
    const newDays = rentalDaysT(r.issued_at, r.pickup_time, newDue, r.return_time);
    if (oldDays > 0) {
      rental_price = Math.round(r.rental_price * newDays / oldDays);
      amount = rental_price + (r.extra_fee || 0);
    }
  } else if (r.daily_price) {
    const days = rentalDaysT(r.issued_at, r.pickup_time, newDue, r.return_time);
    amount = r.daily_price * days + (r.extra_fee || 0);
  }
  return { amount, rental_price };
}
