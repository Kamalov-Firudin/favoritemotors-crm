// src/lib/debt.js — ЕДИНОЕ правило долга по аренде (01.12.2026).
// Все экраны (Аренды, Календарь, Клиенты, Карточка клиента, Касса, Финансы) берут долг только отсюда,
// чтобы правило не расходилось между экранами (так было с отменёнными арендами).
//
// Правило:
//   • удалённая аренда            — ничего не показывает и никуда не считается;
//   • выдана (active) / завершена — долг = сумма − оплачено; минус = переплата (к возврату/зачёту);
//   • бронь (reserved)            — ещё не долг: показываем «не оплачено» серым, в долги не считаем;
//   • отменена (cancelled)        — долга нет никогда; взятая предоплата = к возврату клиенту.

export const countsAsDebt = (r) => !!r && !r.deleted_at && (r.status === 'active' || r.status === 'completed');

// → { type, value } ; value всегда ≥ 0 (в минорных единицах)
// type: 'debt' | 'credit' | 'unpaid_booking' | 'refund_prepay' | 'none'
export function rentalDebt(r) {
  if (!r || r.deleted_at) return { type: 'none', value: 0 };
  const amount = Number(r.amount || 0);
  const paid = Number(r.paid || 0);
  if (r.status === 'cancelled') return paid > 0 ? { type: 'refund_prepay', value: paid } : { type: 'none', value: 0 };
  const d = amount - paid;
  if (r.status === 'reserved') {
    if (d > 0) return { type: 'unpaid_booking', value: d };
    if (d < 0) return { type: 'credit', value: -d };
    return { type: 'none', value: 0 };
  }
  if (!countsAsDebt(r)) return { type: 'none', value: 0 };
  if (d > 0) return { type: 'debt', value: d };
  if (d < 0) return { type: 'credit', value: -d };
  return { type: 'none', value: 0 };
}

// Подпись и цвет для ячейки «Долг» в таблицах.
export const DEBT_VIEW = {
  debt:           { color: 'var(--warn)',     sign: '',  title: 'долг клиента' },
  credit:         { color: '#3B6D11',         sign: '+', title: 'переплата, к возврату клиенту' },
  unpaid_booking: { color: 'var(--ink-soft)', sign: '',  title: 'бронь: ещё не оплачено (это не долг, пока машина не выдана)' },
  refund_prepay:  { color: '#3B6D11',         sign: '+', title: 'аренда отменена: предоплата к возврату клиенту' },
};
