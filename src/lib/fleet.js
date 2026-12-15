// src/lib/fleet.js — состояние автопарка на сегодня (15.12.2026). Чистая функция, покрыта тестами.
// Плитки «Всего / В аренде / Свободно / На ремонте» и их списки считаются ОДНИМ расчётом,
// поэтому цифра на плитке всегда равна длине списка.
import { isCarInService } from './helpers.js';

const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

export function fleetStatus(cars, rentals, today) {
  const live = (rentals || []).filter((r) => !r.deleted_at);
  const inService = (cars || []).filter(isCarInService);

  // активная аренда по машине (если по ошибке их несколько — берём самую раннюю выдачу)
  const activeByCar = {};
  for (const r of live) {
    if (r.status !== 'active') continue;
    const cur = activeByCar[r.car_id];
    if (!cur || r.issued_at < cur.issued_at) activeByCar[r.car_id] = r;
  }
  // ближайшая бронь по машине
  const nextByCar = {};
  for (const r of live) {
    if (r.status !== 'reserved') continue;
    const cur = nextByCar[r.car_id];
    if (!cur || r.issued_at < cur.issued_at) nextByCar[r.car_id] = r;
  }

  const out = [], free = [], maintenance = [];
  for (const car of inService) {
    const rental = activeByCar[car.id];
    if (rental) {
      const overdueDays = rental.due_at && rental.due_at < today ? dayDiff(rental.due_at, today) : 0;
      out.push({ car, rental, overdueDays });
      continue;
    }
    if (car.status === 'maintenance') { maintenance.push({ car }); continue; }
    const next = nextByCar[car.id] || null;
    const freeDays = next ? Math.max(0, dayDiff(today, next.issued_at)) : null; // 0 = бронь сегодня
    free.push({ car, next, freeDays });
  }
  const byName = (a, b) => String(a.car.name).localeCompare(String(b.car.name));
  out.sort((a, b) => (b.overdueDays - a.overdueDays) || String(a.rental.due_at || '9').localeCompare(String(b.rental.due_at || '9')));
  free.sort((a, b) => (b.freeDays === null) - (a.freeDays === null) || (b.freeDays ?? 0) - (a.freeDays ?? 0) || byName(a, b));
  maintenance.sort(byName);

  return {
    total: inService.length,
    out, free, maintenance,
    reserved: live.filter((r) => r.status === 'reserved').length,
  };
}
