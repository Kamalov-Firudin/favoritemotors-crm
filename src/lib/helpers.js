import { countsAsDebt } from './debt.js';

export const CURRENCIES = ['EUR', 'USD', 'TRY'];
const SYM = { EUR: '€', USD: '$', TRY: '₺' };

export const toMinor = (s) => {
  const n = parseFloat(String(s ?? '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const fromMinor = (m) => (Number(m || 0) / 100).toFixed(2);
export const fmtMoney = (m, cur) => `${fromMinor(m)} ${SYM[cur] || cur || ''}`.trim();
export const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '—');
export const today = () => new Date().toISOString().slice(0, 10);

export const CAR_EXPENSE_CATS = ['ТО', 'Ремонт', 'Страхование', 'Шины', 'Мойка', 'Прочее'];
export const OFFICE_EXPENSE_CATS = ['Аренда', 'Коммунальные услуги', 'Реклама', 'Зарплата', 'Связь', 'Прочее'];

// Срок аренды в днях: начатый день = целый, минимум 1.
// rentalDays('2025-06-01','2025-06-03') = 2 ; тот же день = 1.
export const rentalDays = (start, end) => {
  if (!start || !end) return 0;
  const ms = Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return 0;
  return Math.max(1, Math.ceil(ms / 86400000));
};
// Дни с учётом времени: начатые сутки = целый день (биллинг по 24 часа).
// Льготный час: до +1 часа сверх суток не плюсует день.
// Если оба времени заданы — считаем по часам; иначе по датам.
export const GRACE_MS = 60 * 60 * 1000; // 1 час
export const rentalDaysT = (sDate, sTime, eDate, eTime) => {
  if (!sDate || !eDate) return 0;
  if (sTime && eTime) {
    const ms = Date.parse(`${eDate}T${eTime}:00Z`) - Date.parse(`${sDate}T${sTime}:00Z`);
    if (Number.isFinite(ms)) return Math.max(1, Math.ceil((ms - GRACE_MS) / 86400000));
  }
  return rentalDays(sDate, eDate);
};
// Баланс клиента по валютам: Σ(amount − paid) по его выданным и завершённым арендам.
// + = клиент должен компании ; − = компания должна клиенту (переплата, к зачёту).
// excludeId — исключить конкретную аренду (например, редактируемую сейчас).
export const clientBalance = (rentals, clientId, excludeId) => {
  const byCur = {};
  for (const r of rentals || []) {
    if (r.client_id !== clientId) continue;
    if (!countsAsDebt(r)) continue; // единое правило: src/lib/debt.js
    if (excludeId && r.id === excludeId) continue;
    const d = Number(r.amount || 0) - Number(r.paid || 0);
    byCur[r.currency] = (byCur[r.currency] || 0) + d;
  }
  for (const k of Object.keys(byCur)) if (byCur[k] === 0) delete byCur[k];
  return byCur;
};

// Машина «в работе»: не в корзине и не продана. Проданные остаются в истории (аренды, расходы, отчёты),
// но не предлагаются для броней, календаря, техсостояния и новых расходов.
export const isCarInService = (c) => !!c && c.status !== 'hidden' && c.status !== 'sold';
