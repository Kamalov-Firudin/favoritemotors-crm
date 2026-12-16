// src/lib/api.js
// Полная замена window.api из десктопной версии
// Все данные идут через Supabase вместо SQLite

import { supabase } from './supabase.js';
import { installmentReminders } from './partners.js';
import { toMinor, fromMinor } from './helpers.js';

// ─── Утилиты ──────────────────────────────────────────────────────────────
const nowIso = () => new Date().toISOString();

function carName(c) {
  return `${c.brand || ''} ${c.model || ''}`.trim() || c.name || '(без названия)';
}
function clientName(c) {
  return `${c.last_name || ''} ${c.first_name || ''}`.trim() || c.name || '(без имени)';
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

// ─── Пагинация ────────────────────────────────────────────────────────────
// Supabase-шлюз режет ответ на ~1000 строк (max-rows) БЕЗ ошибки. Голый
// .select('*') молча теряет всё сверх лимита → отчёты занижают деньги.
// fetchAll тянет страницами, пока страница не окажется неполной.
// makeQuery() ДОЛЖНА возвращать свежий билдер: .range() применяется поверх,
// а вторичный .order('id') внутри запросов гарантирует стабильные границы страниц.
const PAGE = 1000;
async function fetchAll(makeQuery) {
  let all = [], from = 0;
  for (;;) {
    const { data, error } = await makeQuery().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return all;
}

// ─── Аудит лог ────────────────────────────────────────────────────────────
async function audit(action, table_name, record_id, description) {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from('audit_log').insert({
      user_email: user.email,
      action,
      table_name,
      record_id: record_id || null,
      description,
    });
  } catch (e) { /* не блокируем основную операцию */ }
}

export const auditLog = {
  list: () => q(supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(500)),
};


export const cars = {
  // машины прячутся через status='hidden' (штатный механизм), это и есть их «корзина»
  list: () => q(supabase.from('cars').select('*').neq('status', 'hidden').order('name')),
  listAll: () => q(supabase.from('cars').select('*').order('name')),
  trash: () => q(supabase.from('cars').select('*').eq('status', 'hidden').order('name')),
  create: async (c) => {
    const name = carName(c);
    const { data, error } = await supabase.from('cars').insert({ ...c, name }).select().single();
    if (error) throw new Error(error.message);
    await audit('create', 'cars', data.id, `Добавлена машина: ${name}`);
    return data;
  },
  update: async (c) => {
    const name = carName(c);
    const { error } = await supabase.from('cars').update({ ...c, name }).eq('id', c.id);
    if (error) throw new Error(error.message);
    await audit('update', 'cars', c.id, `Изменена машина: ${name}`);
  },
  // «спрятать в корзину» — это не физическое удаление, а смена статуса (UPDATE)
  hide: async (id) => {
    const { data: c } = await supabase.from('cars').select('name').eq('id', id).single();
    const { error } = await supabase.from('cars').update({ status: 'hidden' }).eq('id', id);
    if (error) throw new Error(error.message);
    await audit('update', 'cars', id, `Машина скрыта в корзину: ${c?.name || '#' + id}`);
  },
  restore: async (id) => {
    const { data: c } = await supabase.from('cars').select('name').eq('id', id).single();
    const { error } = await supabase.from('cars').update({ status: 'free' }).eq('id', id);
    if (error) throw new Error(error.message);
    await audit('update', 'cars', id, `Машина восстановлена из корзины: ${c?.name || '#' + id}`);
  },
  // физическое удаление — только admin (RLS пропустит только его)
  purge: async (id) => {
    const { data: c } = await supabase.from('cars').select('name').eq('id', id).single();
    const { error } = await supabase.from('cars').delete().eq('id', id);
    if (error) throw new Error(error.message);
    await audit('delete', 'cars', id, `Удалена машина НАВСЕГДА: ${c?.name || '#' + id}`);
  },
};

// ─── Клиенты ──────────────────────────────────────────────────────────────
export const clients = {
  list: () => fetchAll(() => supabase.from('clients').select('*').is('deleted_at', null).order('last_name').order('first_name').order('id')),
  trash: () => fetchAll(() => supabase.from('clients').select('*').not('deleted_at', 'is', null).order('last_name').order('id')),
  create: async (c) => {
    const name = clientName(c);
    const { data, error } = await supabase.from('clients').insert({ ...c, name }).select().single();
    if (error) throw new Error(error.message);
    await audit('create', 'clients', data.id, `Добавлен клиент: ${name}`);
    return data;
  },
  update: async (c) => {
    const name = clientName(c);
    const { error } = await supabase.from('clients').update({ ...c, name }).eq('id', c.id);
    if (error) throw new Error(error.message);
    await audit('update', 'clients', c.id, `Изменён клиент: ${name}`);
  },
  // soft-delete: ставим deleted_at. Триггер в БД не даст скрыть клиента с живой историей.
  remove: async (id) => {
    const { data: c } = await supabase.from('clients').select('name').eq('id', id).single();
    const { error } = await supabase.from('clients').update({ deleted_at: nowIso() }).eq('id', id);
    if (error) throw new Error(error.message);
    await audit('delete', 'clients', id, `Клиент скрыт в корзину: ${c?.name || '#' + id}`);
  },
  restore: async (id) => {
    const { data: c } = await supabase.from('clients').select('name').eq('id', id).single();
    const { error } = await supabase.from('clients').update({ deleted_at: null }).eq('id', id);
    if (error) throw new Error(error.message);
    await audit('update', 'clients', id, `Клиент восстановлен из корзины: ${c?.name || '#' + id}`);
  },
  purge: async (id) => {
    const { data: c } = await supabase.from('clients').select('name').eq('id', id).single();
    const { error } = await supabase.from('clients').delete().eq('id', id);
    if (error) throw new Error(error.message);
    await audit('delete', 'clients', id, `Удалён клиент НАВСЕГДА: ${c?.name || '#' + id}`);
  },
};

// ─── Конфликт броней ──────────────────────────────────────────────────────
async function findConflict({ car_id, issued_at, due_at, returned_at, pickup_time, return_time, excludeId }) {
  let query = supabase
    .from('rentals')
    .select('*, clients(name)')
    .eq('car_id', car_id)
    .is('deleted_at', null)
    .neq('status', 'cancelled');
  if (excludeId) query = query.neq('id', excludeId);
  const { data: candidates } = await query;
  if (!candidates) return null;

  const startOf = (d, t) => d + 'T' + (t || '12:00');
  const endOf = (ret, due, t) => ret ? startOf(ret, t) : (due ? startOf(due, t) : '9999-12-31T23:59');
  const aStart = startOf(issued_at, pickup_time);
  const aEnd = endOf(returned_at, due_at, return_time);

  for (const r of candidates) {
    const bStart = startOf(r.issued_at, r.pickup_time);
    const bEnd = endOf(r.returned_at, r.due_at, r.return_time);
    if (aStart < bEnd && bStart < aEnd) return r;
  }
  return null;
}

// ─── Аренды ───────────────────────────────────────────────────────────────
function mapRental(r) {
  return {
    ...r,
    car_name: r.cars?.name,
    car_plate: r.cars?.plate,
    client_name: r.clients?.name,
    client_phone: r.clients?.phone,
  };
}
export const rentals = {
  list: async () => {
    const data = await fetchAll(() => supabase
      .from('rentals')
      .select('*, cars(name, plate), clients(name, phone)')
      .is('deleted_at', null)
      .order('issued_at', { ascending: false })
      .order('id'));
    return data.map(mapRental);
  },
  trash: async () => {
    const data = await fetchAll(() => supabase
      .from('rentals')
      .select('*, cars(name, plate), clients(name, phone)')
      .not('deleted_at', 'is', null)
      .order('issued_at', { ascending: false })
      .order('id'));
    return data.map(mapRental);
  },
  create: async (r) => {
    const conflict = await findConflict(r);
    if (conflict) throw new Error(`CONFLICT|${conflict.clients?.name}|${conflict.issued_at}|${conflict.returned_at || conflict.due_at || ''}`);
    const { paid: _paidIgnored, ...rentalRow } = r; // paid ведёт журнал платежей, не форма
    const { data, error } = await supabase.from('rentals').insert({ ...rentalRow, paid: 0 }).select('*, cars(name), clients(name)').single();
    if (error) throw new Error(error.message);
    await audit('create', 'rentals', data.id, `Создана бронь: ${data.cars?.name} — ${data.clients?.name} · ${data.issued_at}`);
    return data;
  },
  update: async (r) => {
    const conflict = await findConflict({ ...r, excludeId: r.id });
    if (conflict) throw new Error(`CONFLICT|${conflict.clients?.name}|${conflict.issued_at}|${conflict.returned_at || conflict.due_at || ''}`);
    const { id, paid: _paidIgnored, cars: _c, clients: _cl, car_name, car_plate, client_name, client_phone, ...rest } = r; // paid не трогаем — им управляет журнал платежей
    const { error } = await supabase.from('rentals').update(rest).eq('id', id);
    if (error) throw new Error(error.message);
    const carClient = `${car_name || ''} — ${client_name || ''}`.trim();
    const action = rest.status === 'completed' ? `Возврат: ${carClient}` : rest.status === 'active' ? `Выдача: ${carClient}` : rest.status === 'cancelled' ? `Отмена брони: ${carClient}` : `Изменена аренда: ${carClient}`;
    await audit('update', 'rentals', id, action);
  },
  // soft-delete
  remove: async (id) => {
    const { data: r } = await supabase.from('rentals').select('cars(name), clients(name)').eq('id', id).single();
    const { error } = await supabase.from('rentals').update({ deleted_at: nowIso() }).eq('id', id);
    if (error) throw new Error(error.message);
    await audit('delete', 'rentals', id, `Аренда скрыта в корзину: ${r?.cars?.name || ''} — ${r?.clients?.name || ''}`);
  },
  restore: async (id) => {
    const { data: r } = await supabase.from('rentals').select('issued_at, due_at, returned_at, cars(name, plate), clients(name)').eq('id', id).single();
    const { error } = await supabase.from('rentals').update({ deleted_at: null }).eq('id', id);
    if (error) throw new Error(error.message);
    const label = r ? `${r.cars?.name || ''}${r.cars?.plate ? ' ' + r.cars.plate : ''} — ${r.clients?.name || ''} · ${r.issued_at || ''}${r.returned_at || r.due_at ? '–' + (r.returned_at || r.due_at) : ''}` : `#${id}`;
    await audit('update', 'rentals', id, `Аренда восстановлена из корзины: ${label}`);
  },
  purge: async (id) => {
    // Временная защита (этап 0): FK payments.rental_id → rentals стоит ON DELETE CASCADE,
    // поэтому физическое удаление аренды молча стёрло бы её платежи — в т.ч. лежащие в корзине.
    // Считаем ВСЕ платежи аренды, без фильтра по deleted_at. Если подсчёт не удался — не удаляем.
    const n = await payments.countForRental(id);
    if (n > 0) throw new Error(`PAYMENTS_EXIST|${n}`);
    const { data: r } = await supabase.from('rentals').select('issued_at, due_at, returned_at, cars(name, plate), clients(name)').eq('id', id).single();
    const label = r ? `${r.cars?.name || ''}${r.cars?.plate ? ' ' + r.cars.plate : ''} — ${r.clients?.name || ''} · ${r.issued_at || ''}${r.returned_at || r.due_at ? '–' + (r.returned_at || r.due_at) : ''}` : `#${id}`;
    const { error } = await supabase.from('rentals').delete().eq('id', id);
    if (error) throw new Error(error.message);
    await audit('delete', 'rentals', id, `Удалена аренда НАВСЕГДА: ${label}`);
  },
};

// ─── Платежи (кассовый журнал) ────────────────────────────────────────────
// Категории платежа: стабильные ASCII-ключи + русские подписи для UI.
// Только 'rental' идёт в долг клиента; остальное — прочий приход в кассу.
export const PAYMENT_KINDS = ['rental', 'damage', 'fine', 'other'];
export const PAYMENT_KIND_LABELS = { rental: 'Аренда', damage: 'Повреждение', fine: 'Штраф', other: 'Прочее' };

// rentals.paid — это КЭШ-итог. Единственный писатель paid — этот модуль:
// recalcRentalPaid пересчитывает paid как сумму всех платежей аренды.
// Депозит (deposit) сюда НЕ входит — он возвратный, не доход.
async function recalcRentalPaid(rental_id) {
  // В долг клиента идут ТОЛЬКО арендные платежи (kind='rental').
  // Повреждение/штраф/прочее — это не оплата аренды, в долг не входят.
  // Скрытые в корзину (deleted_at) тоже не считаем. NULL-kind трактуем как 'rental'
  // (страховка на случай строк до миграции — их быть не должно).
  const rows = await fetchAll(() => supabase.from('payments').select('amount, kind').eq('rental_id', rental_id).is('deleted_at', null));
  const total = rows
    .filter((r) => (r.kind ?? 'rental') === 'rental')
    .reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const { error } = await supabase.from('rentals').update({ paid: total }).eq('id', rental_id);
  if (error) throw new Error(error.message);
  return total;
}

export const payments = {
  // Сколько платежей у аренды ВСЕГО: живые + в корзине (deleted_at не фильтруем намеренно).
  countForRental: async (rental_id) => {
    const { count, error } = await supabase.from('payments').select('id', { count: 'exact', head: true }).eq('rental_id', rental_id);
    if (error) throw new Error('Не удалось проверить платежи аренды: ' + error.message);
    if (count === null || count === undefined) throw new Error('Не удалось проверить платежи аренды');
    return count;
  },
  // То же для списка аренд (для корзины): { rental_id: число_платежей }, включая скрытые платежи.
  countByRentals: async (rentalIds) => {
    const out = {};
    if (!rentalIds.length) return out;
    const rows = await fetchAll(() => supabase.from('payments').select('id, rental_id').in('rental_id', rentalIds).order('id'));
    for (const p of rows) out[p.rental_id] = (out[p.rental_id] || 0) + 1;
    return out;
  },

  // живые платежи аренды, свежие сверху (скрытые в корзину не показываем)
  listByRental: (rental_id) => fetchAll(() => supabase
    .from('payments').select('*').eq('rental_id', rental_id).is('deleted_at', null)
    .order('paid_at', { ascending: false }).order('id', { ascending: false })),

  // живые платежи с car_id аренды — для кассовых отчётов (фильтрация по дате на клиенте).
  // Платежи аренд, убранных в корзину, в кассу НЕ входят: аренда в корзине = её не было.
  // Восстановят аренду из корзины — её платежи вернутся в кассу сами (ничего не удаляем).
  listAll: async () => {
    const rows = await fetchAll(() => supabase
      .from('payments').select('*, rentals(car_id, deleted_at)').is('deleted_at', null)
      .order('paid_at', { ascending: false }).order('id', { ascending: false }));
    return rows.filter((p) => p.rentals && !p.rentals.deleted_at);
  },

  // корзина: скрытые платежи + данные аренды для подписи.
  // У rentals НЕТ колонок car_name/client_name (их собирает mapRental) — берём имена
  // через вложенные связи cars/clients и раскладываем в те же поля, что ждёт Trash.jsx.
  trash: async () => {
    const rows = await fetchAll(() => supabase
      .from('payments').select('*, rentals(issued_at, cars(name), clients(name))').not('deleted_at', 'is', null)
      .order('paid_at', { ascending: false }).order('id', { ascending: false }));
    return rows.map((p) => ({
      ...p,
      rentals: p.rentals ? { ...p.rentals, car_name: p.rentals.cars?.name, client_name: p.rentals.clients?.name } : null,
    }));
  },

  // добавить платёж → пишем в журнал и синхронно поднимаем кэш rentals.paid
  // kind: rental (по умолчанию) | damage | fine | other. Неарендные в долг не идут.
  // account_id / method — касса и способ (миграция «Кассы» 01.12.2026). Пусто = касса по умолчанию своей валюты.
  add: async ({ rental_id, paid_at, amount, currency, note, kind, account_id, method }) => {
    const amt = Number(amount) || 0;
    const k = PAYMENT_KINDS.includes(kind) ? kind : 'rental';
    const { data, error } = await supabase.from('payments')
      .insert({ rental_id, paid_at, amount: amt, currency, note: note || null, kind: k, account_id: account_id || null, method: method || null })
      .select().single();
    if (error) throw new Error(error.message);
    const total = await recalcRentalPaid(rental_id);
    await audit('create', 'payments', data.id, `Платёж ${(amt / 100).toFixed(2)} ${currency} от ${paid_at}${k !== 'rental' ? ` (${PAYMENT_KIND_LABELS[k]})` : ''}`);
    return { payment: data, paid: total };
  },

  // soft-delete: прячем платёж в корзину (staff+admin) → пересчитать кэш без него
  remove: async (id) => {
    const { data: p } = await supabase.from('payments').select('rental_id, amount, currency, paid_at').eq('id', id).single();
    const { error } = await supabase.from('payments').update({ deleted_at: nowIso() }).eq('id', id);
    if (error) throw new Error(error.message);
    if (!p) return null;
    const total = await recalcRentalPaid(p.rental_id);
    await audit('delete', 'payments', id, `Платёж скрыт в корзину: ${(p.amount / 100).toFixed(2)} ${p.currency} от ${p.paid_at}`);
    return total;
  },

  // восстановить платёж из корзины → снова учесть в кэше
  restore: async (id) => {
    const { data: p } = await supabase.from('payments').select('rental_id, amount, currency, paid_at').eq('id', id).single();
    const { error } = await supabase.from('payments').update({ deleted_at: null }).eq('id', id);
    if (error) throw new Error(error.message);
    if (!p) return null;
    const total = await recalcRentalPaid(p.rental_id);
    await audit('update', 'payments', id, `Платёж восстановлен из корзины: ${(p.amount / 100).toFixed(2)} ${p.currency} от ${p.paid_at}`);
    return total;
  },

  // удалить платёж НАВСЕГДА (только admin по RLS) → пересчитать кэш
  purge: async (id) => {
    const { data: p } = await supabase.from('payments').select('rental_id, amount, currency, paid_at').eq('id', id).single();
    const { error } = await supabase.from('payments').delete().eq('id', id);
    if (error) throw new Error(error.message);
    if (!p) return null;
    const total = await recalcRentalPaid(p.rental_id);
    await audit('delete', 'payments', id, `Удалён платёж НАВСЕГДА: ${(p.amount / 100).toFixed(2)} ${p.currency} от ${p.paid_at}`);
    return total;
  },
};

// ─── Расходы машин ────────────────────────────────────────────────────────
export const carExpenses = {
  listByCar: (car_id) => q(supabase.from('car_expenses').select('*').eq('car_id', car_id).is('deleted_at', null).order('date', { ascending: false })),
  listAll: async () => {
    const data = await fetchAll(() => supabase.from('car_expenses').select('*, cars(name)').is('deleted_at', null).order('date', { ascending: false }).order('id'));
    return data.map(e => ({ ...e, car_name: e.cars?.name }));
  },
  trash: async () => {
    const data = await fetchAll(() => supabase.from('car_expenses').select('*, cars(name)').not('deleted_at', 'is', null).order('date', { ascending: false }).order('id'));
    return data.map(e => ({ ...e, car_name: e.cars?.name }));
  },
  create: async (e) => {
    const data = await q(supabase.from('car_expenses').insert(e).select().single());
    await audit('create', 'car_expenses', data.id, `Расход машины: ${e.description} · ${(e.amount/100).toFixed(2)} ${e.currency}`);
    return data;
  },
  update: async ({ id, cars: _c, car_name, ...rest }) => {
    await q(supabase.from('car_expenses').update(rest).eq('id', id));
    await audit('update', 'car_expenses', id, `Изменён расход машины: ${rest.description} · ${(rest.amount/100).toFixed(2)} ${rest.currency}`);
  },
  remove: async (id) => {
    const { data: e } = await supabase.from('car_expenses').select('description').eq('id', id).single();
    await q(supabase.from('car_expenses').update({ deleted_at: nowIso() }).eq('id', id));
    await audit('delete', 'car_expenses', id, `Расход машины скрыт в корзину: ${e?.description || '#' + id}`);
  },
  restore: async (id) => {
    await q(supabase.from('car_expenses').update({ deleted_at: null }).eq('id', id));
    await audit('update', 'car_expenses', id, `Расход машины восстановлен #${id}`);
  },
  purge: async (id) => {
    await q(supabase.from('car_expenses').delete().eq('id', id));
    await audit('delete', 'car_expenses', id, `Удалён расход машины НАВСЕГДА #${id}`);
  },
};

// ─── Расходы офиса ────────────────────────────────────────────────────────
export const officeExpenses = {
  list: () => fetchAll(() => supabase.from('office_expenses').select('*').is('deleted_at', null).order('date', { ascending: false }).order('id')),
  trash: () => fetchAll(() => supabase.from('office_expenses').select('*').not('deleted_at', 'is', null).order('date', { ascending: false }).order('id')),
  create: async (e) => {
    const data = await q(supabase.from('office_expenses').insert(e).select().single());
    await audit('create', 'office_expenses', data.id, `Расход офиса: ${e.description} · ${(e.amount/100).toFixed(2)} ${e.currency}`);
    return data;
  },
  update: async ({ id, ...rest }) => {
    await q(supabase.from('office_expenses').update(rest).eq('id', id));
    await audit('update', 'office_expenses', id, `Изменён расход офиса: ${rest.description} · ${(rest.amount/100).toFixed(2)} ${rest.currency}`);
  },
  remove: async (id) => {
    const { data: e } = await supabase.from('office_expenses').select('description').eq('id', id).single();
    await q(supabase.from('office_expenses').update({ deleted_at: nowIso() }).eq('id', id));
    await audit('delete', 'office_expenses', id, `Расход офиса скрыт в корзину: ${e?.description || '#' + id}`);
  },
  restore: async (id) => {
    await q(supabase.from('office_expenses').update({ deleted_at: null }).eq('id', id));
    await audit('update', 'office_expenses', id, `Расход офиса восстановлен #${id}`);
  },
  purge: async (id) => {
    await q(supabase.from('office_expenses').delete().eq('id', id));
    await audit('delete', 'office_expenses', id, `Удалён расход офиса НАВСЕГДА #${id}`);
  },
};

// ─── Касса (миграция 01.12.2026) ──────────────────────────────────────────
// Кассы: Наличные $/€/₺, Банк ₺. Стартовые остатки меняет только админ (RLS).
export const METHOD_BY_KIND = { cash: 'cash', bank: 'transfer', card: 'card', other: null };
// Курсы валют по месяцам (fx_rates). Вводит вручную только админ (RLS), раз в месяц.
// Если таблицы ещё нет (миграция не выполнена) — пустой список, отчёты работают без курса.
export const fxRates = {
  list: async () => {
    const { data, error } = await supabase.from('fx_rates').select('month, usd_try, eur_try, source, updated_at, updated_by').order('month');
    return error ? [] : data;
  },
  // month: 'YYYY-MM'; курсы — числа (сколько ₺ за 1 $ / 1 €) или null
  save: async ({ month, usd_try, eur_try }) => {
    const { data: { user } } = await supabase.auth.getUser();
    const row = { month: `${month}-01`, usd_try, eur_try, source: 'manual', updated_at: new Date().toISOString(), updated_by: user?.email || null };
    const { data, error } = await supabase.from('fx_rates').upsert(row, { onConflict: 'month' }).select();
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Курс не сохранён: вводить курс может только администратор.');
    await audit('update', 'fx_rates', null, `Курс ${month}: 1 $ = ${usd_try ?? '—'} ₺, 1 € = ${eur_try ?? '—'} ₺`);
    return data[0];
  },
};

// ── Распределение прибыли и рассрочки (16.12.2026) ──
// Таблицы partners / installments / partner_payouts (migration_partners.sql). Вносить и менять — только админ (RLS).
// Если таблиц ещё нет — пустые списки, остальная CRM работает.
const soft = async (q) => { const { data, error } = await q; return error ? [] : data; };
export const partners = {
  list: () => soft(supabase.from('partners').select('*').order('sort_order')),
};
const cleanInst = (x) => ({
  car_id: x.car_id, seller: x.seller || null, total_amount: x.total_amount, currency: x.currency,
  kind: x.kind || 'fixed', due_date: x.due_date || null, paid_before_amount: x.paid_before_amount || 0,
  down_payment: x.down_payment || 0, down_date: x.down_date || null, payments_count: x.payments_count ?? null,
  payment_amount: x.payment_amount ?? null, first_payment_date: x.first_payment_date || null, paid_before: x.paid_before || 0,
  payer: x.payer || 'investor', note: x.note || null,
});
export const installments = {
  list: () => soft(supabase.from('installments').select('*').is('deleted_at', null).order('id')),
  create: async (x) => {
    const { data, error } = await supabase.from('installments').insert(cleanInst(x)).select();
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Рассрочку может оформить только администратор.');
    await audit('create', 'installments', data[0].id, `Рассрочка: машина #${x.car_id}, ${x.kind === 'flexible' ? 'свободные платежи до ' + x.due_date : x.payments_count + ' платежей'}`);
    return data[0];
  },
  update: async (x) => {
    const { data, error } = await supabase.from('installments').update(cleanInst(x)).eq('id', x.id).select();
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Менять рассрочку может только администратор.');
    await audit('update', 'installments', x.id, `Изменена рассрочка: машина #${x.car_id}`);
    return data[0];
  },
  remove: async (id) => {
    const { data, error } = await supabase.from('installments').update({ deleted_at: new Date().toISOString() }).eq('id', id).select();
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Удалять рассрочку может только администратор.');
    await audit('delete', 'installments', id, 'Рассрочка удалена (мягко)');
  },
};
export const partnerPayouts = {
  list: () => soft(supabase.from('partner_payouts').select('*').is('deleted_at', null).order('pay_date')),
  create: async (x) => {
    const { data: { user } } = await supabase.auth.getUser();
    const row = {
      pay_date: x.pay_date, month: `${x.month}-01`, partner_id: x.partner_id, kind: x.kind,
      installment_id: x.kind === 'installment' ? x.installment_id : null, amount: x.amount, currency: x.currency,
      account_id: x.account_id || null, from_share: x.from_share !== false, note: x.note || null, created_by: user?.email || null,
    };
    const { data, error } = await supabase.from('partner_payouts').insert(row).select();
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Вносить выплаты может только администратор.');
    await audit('create', 'partner_payouts', data[0].id, `${x.kind === 'installment' ? 'Платёж по рассрочке' : 'Выплата'}: ${(x.amount / 100).toFixed(2)} ${x.currency} за ${x.month}`);
    return data[0];
  },
  remove: async (id) => {
    const { data, error } = await supabase.from('partner_payouts').update({ deleted_at: new Date().toISOString() }).eq('id', id).select();
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Удалять выплаты может только администратор.');
    await audit('delete', 'partner_payouts', id, 'Выплата удалена (мягко)');
  },
};

export const cashAccounts = {
  list: () => q(supabase.from('cash_accounts').select('*').is('deleted_at', null).order('sort_order').order('id')),
  // Стартовый остаток после пересчёта денег: фиксируем сумму, когда и кем сверено.
  setOpening: async ({ id, opening_balance, opening_date }) => {
    const { data: { user } } = await supabase.auth.getUser();
    const patch = { opening_balance, opening_confirmed_at: nowIso(), opening_confirmed_by: user?.email || null };
    if (opening_date) patch.opening_date = opening_date;
    const rows = await q(supabase.from('cash_accounts').update(patch).eq('id', id).select());
    const data = rows?.[0];
    if (!data) throw new Error('Не сохранено: менять стартовые остатки может только администратор.');
    await audit('update', 'cash_accounts', id, `Стартовый остаток «${data.name}»: ${(opening_balance / 100).toFixed(2)} ${data.currency} на ${data.opening_date}`);
    return data;
  },
};
// Все движения денег по кассам (представление v_cash_movements). До старта кассы и из корзины — не входят.
export const cashMovements = {
  until: (to) => fetchAll(() => supabase.from('v_cash_movements').select('*').lte('op_date', to)
    .order('op_date').order('source').order('source_id')),
};
export const cashTransfers = {
  create: async (t) => {
    const data = await q(supabase.from('cash_transfers').insert(t).select().single());
    await audit('create', 'cash_transfers', data.id, `Перевод между кассами ${t.transfer_date}: ${(t.amount_from / 100).toFixed(2)} → ${(t.amount_to / 100).toFixed(2)}${t.fx_rate ? ` по курсу ${t.fx_rate}` : ''}`);
    return data;
  },
  remove: async (id) => {
    await q(supabase.from('cash_transfers').update({ deleted_at: nowIso() }).eq('id', id));
    await audit('delete', 'cash_transfers', id, `Перевод между кассами скрыт #${id}`);
  },
};

// ─── Техсостояние ─────────────────────────────────────────────────────────
export const maintenance = {
  list: async () => {
    const { data, error } = await supabase.from('maintenance').select('*, cars(name, plate, status)').order('car_id');
    if (error) throw new Error(error.message);
    // проданные и скрытые машины не обслуживаем: их записи не показываются и не дают уведомлений
    return data
      .filter(m => m.cars && m.cars.status !== 'sold' && m.cars.status !== 'hidden')
      .map(m => ({ ...m, car_name: m.cars?.name, car_plate: m.cars?.plate }));
  },
  create: async (m) => {
    const { data: car } = await supabase.from('cars').select('name').eq('id', m.car_id).single();
    const data = await q(supabase.from('maintenance').insert(m).select().single());
    await audit('create', 'maintenance', data.id, `Добавлено техсостояние: ${car?.name || '#' + m.car_id}`);
    return data;
  },
  update: async ({ id, cars: _c, car: _car, car_name, car_plate, inspDays, insDays, inspStatus, insStatus, oilSt, worstStatus, ...rest }) => {
    await q(supabase.from('maintenance').update(rest).eq('id', id));
    await audit('update', 'maintenance', id, `Изменено техсостояние: ${car_name || '#' + id}`);
  },
  remove: async (id) => {
    const { data: m } = await supabase.from('maintenance').select('car_id, cars(name)').eq('id', id).single();
    await q(supabase.from('maintenance').delete().eq('id', id));
    await audit('delete', 'maintenance', id, `Удалена запись техсостояния: ${m?.cars?.name || '#' + id}`);
  },
  // обновить текущий пробег машины (вызывается при возврате аренды).
  // Не понижаем одометр. Если записи техсостояния у машины нет — создаём её,
  // чтобы пробег всегда статично записывался и работало уведомление о масле.
  setCurrentKm: async (car_id, km) => {
    if (!car_id || !Number.isFinite(Number(km))) return false;
    const { data: rows } = await supabase.from('maintenance').select('id, current_km').eq('car_id', car_id).limit(1);
    if (rows && rows.length) {
      const row = rows[0];
      if (row.current_km != null && Number(km) < Number(row.current_km)) return false; // не понижаем
      const { error } = await supabase.from('maintenance').update({ current_km: Number(km) }).eq('id', row.id);
      if (error) throw new Error(error.message);
      await audit('update', 'maintenance', row.id, `Пробег обновлён при возврате: ${Number(km).toLocaleString()} км`);
      return true;
    }
    // записи нет — создаём минимальную
    const { data: created, error } = await supabase.from('maintenance').insert({ car_id, current_km: Number(km) }).select().single();
    if (error) throw new Error(error.message);
    await audit('create', 'maintenance', created.id, `Создана запись техсостояния, пробег: ${Number(km).toLocaleString()} км`);
    return true;
  },
};

// ─── Статистика ───────────────────────────────────────────────────────────
export async function getStats() {
  const [{ count: total }, { count: out }, { count: reserved }, { count: maint }] = await Promise.all([
    supabase.from('cars').select('*', { count: 'exact', head: true }).not('status', 'in', '(hidden,sold)'),
    supabase.from('rentals').select('car_id', { count: 'exact', head: true }).is('deleted_at', null).eq('status', 'active'),
    supabase.from('rentals').select('car_id', { count: 'exact', head: true }).is('deleted_at', null).eq('status', 'reserved'),
    supabase.from('cars').select('*', { count: 'exact', head: true }).eq('status', 'maintenance'),
  ]);
  return { total: total || 0, out: out || 0, reserved: reserved || 0, maintenance: maint || 0, free: Math.max(0, (total || 0) - (out || 0) - (maint || 0)) };
}

// ─── Уведомления ─────────────────────────────────────────────────────────
export async function getNotifications() {
  const todayStr = new Date().toISOString().slice(0, 10);
  const tomorrowStr = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const in2Str = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const in15Str = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);

  const [rentalsData, maintData, instData, payData, carsData] = await Promise.all([
    rentals.list(),
    maintenance.list(),
    installments.list(),
    partnerPayouts.list(),
    soft(supabase.from('cars').select('id, name, plate, status')),
  ]);

  const notes = [];
  const fmtDate = (d) => d ? d.split('-').reverse().join('.') : '';

  rentalsData.filter(r => r.status === 'active' && r.due_at && r.due_at < todayStr).forEach(r => {
    const days = Math.round((new Date(todayStr) - new Date(r.due_at)) / 86400000);
    notes.push({ id: `overdue-${r.id}`, type: 'overdue', text: `Просрочен возврат на ${days} дн — ${r.car_name}`, sub: `${r.client_name} · должен был вернуть ${fmtDate(r.due_at)}`, tab: 'rentals' });
  });
  rentalsData.filter(r => r.status === 'active' && r.due_at === todayStr).forEach(r => {
    notes.push({ id: `today-${r.id}`, type: 'urgent', text: `Сегодня возврат — ${r.car_name}`, sub: `${r.client_name} · до ${r.return_time || '—'}`, tab: 'rentals' });
  });
  rentalsData.filter(r => r.status === 'active' && r.due_at === tomorrowStr).forEach(r => {
    notes.push({ id: `return-${r.id}`, type: 'warn', text: `Завтра ${fmtDate(r.due_at)} возврат — ${r.car_name}`, sub: r.client_name, tab: 'rentals' });
  });
  rentalsData.filter(r => r.status === 'active' && r.due_at === in2Str).forEach(r => {
    notes.push({ id: `return2-${r.id}`, type: 'info', text: `Послезавтра ${fmtDate(r.due_at)} возврат — ${r.car_name}`, sub: r.client_name, tab: 'rentals' });
  });
  rentalsData.filter(r => r.status === 'reserved' && r.issued_at === todayStr).forEach(r => {
    notes.push({ id: `book-today-${r.id}`, type: 'urgent', text: `Сегодня выдача — ${r.car_name}`, sub: `Бронь: ${r.client_name} · ${r.pickup_time || '—'}`, tab: 'bookings' });
  });
  rentalsData.filter(r => r.status === 'reserved' && r.issued_at === tomorrowStr).forEach(r => {
    notes.push({ id: `book-tmr-${r.id}`, type: 'warn', text: `Завтра ${fmtDate(r.issued_at)} выдача — ${r.car_name}`, sub: `Бронь: ${r.client_name}`, tab: 'bookings' });
  });
  rentalsData.filter(r => r.status === 'reserved' && r.issued_at === in2Str).forEach(r => {
    notes.push({ id: `book-2-${r.id}`, type: 'info', text: `Послезавтра ${fmtDate(r.issued_at)} выдача — ${r.car_name}`, sub: `Бронь: ${r.client_name}`, tab: 'bookings' });
  });
  // Осмотр/страховка: показываем на отметках 30, 20, 10 дней, затем каждый день от 5 и просрочку.
  const stepShow = (days) => days < 0 || days <= 5 || days === 10 || days === 20 || days === 30;
  maintData.forEach(m => {
    if (m.insurance_date) {
      const days = Math.round((new Date(m.insurance_date) - new Date(todayStr)) / 86400000);
      if (stepShow(days)) {
        notes.push({ id: `ins-${m.id}`, type: days < 0 ? 'overdue' : days <= 5 ? 'urgent' : 'warn', text: days < 0 ? `Страховка просрочена — ${m.car_name}` : `Страховка истекает через ${days} дн — ${m.car_name}`, sub: `${fmtDate(m.insurance_date)} · ${m.car_plate || ''}`, tab: 'maintenance' });
      }
    }
    if (m.inspection_date) {
      const days = Math.round((new Date(m.inspection_date) - new Date(todayStr)) / 86400000);
      if (stepShow(days)) {
        notes.push({ id: `insp-${m.id}`, type: days < 0 ? 'overdue' : days <= 5 ? 'urgent' : 'warn', text: days < 0 ? `Тех. осмотр просрочен — ${m.car_name}` : `Тех. осмотр через ${days} дн — ${m.car_name}`, sub: `${fmtDate(m.inspection_date)} · ${m.car_plate || ''}`, tab: 'maintenance' });
      }
    }
    if (m.oil_next_km && m.current_km && m.oil_next_km - m.current_km <= 500) {
      const left = m.oil_next_km - m.current_km;
      notes.push({ id: `oil-${m.id}`, type: left <= 0 ? 'overdue' : 'warn', text: left <= 0 ? `Масло просрочено — ${m.car_name}` : `Замена масла через ${left} км — ${m.car_name}`, sub: `Пробег ${m.current_km?.toLocaleString()} · след. ${m.oil_next_km?.toLocaleString()} км`, tab: 'maintenance' });
    }
  });

  // Рассрочки: просроченные платежи и платежи в ближайшие 3 дня (проданные машины — тоже, долг остаётся)
  installmentReminders(instData, payData, carsData, todayStr, 3).forEach(({ inst, car, item, kind, flexible }) => {
    const money = `${(item.amount / 100).toLocaleString('ru-RU')} ${inst.currency}`;
    if (flexible) {
      notes.push({
        id: `inst-${inst.id}-due`, type: kind === 'late' ? 'overdue' : 'warn',
        text: kind === 'late' ? `Срок рассрочки прошёл, долг не закрыт — ${car?.name || 'машина #' + inst.car_id}` : `Скоро конец срока рассрочки — ${car?.name || 'машина #' + inst.car_id}`,
        sub: `осталось ${money} · выплатить до ${fmtDate(item.date)}`, tab: 'finances',
      });
      return;
    }
    notes.push({
      id: `inst-${inst.id}-${item.n}`, type: kind === 'late' ? 'overdue' : (item.date === todayStr ? 'urgent' : 'warn'),
      text: kind === 'late' ? `Просрочен платёж по рассрочке — ${car?.name || 'машина #' + inst.car_id}` : `${item.date === todayStr ? 'Сегодня' : fmtDate(item.date)} платёж по рассрочке — ${car?.name || 'машина #' + inst.car_id}`,
      sub: `${money} · платёж ${item.n} из ${inst.payments_count} · ${fmtDate(item.date)}`, tab: 'finances',
    });
  });

  const order = { overdue: 0, urgent: 1, warn: 2, info: 3 };
  return notes.sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9));
}

export const CAR_EXPENSE_CATS = ['ТО', 'Ремонт', 'Страхование', 'Шины', 'Мойка', 'Прочее'];
export const OFFICE_EXPENSE_CATS = ['Аренда', 'Коммунальные услуги', 'Реклама', 'Зарплата', 'Связь', 'Прочее'];

// текущая роль пользователя (admin|staff|viewer)
export async function getMyRole() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return 'viewer';
  const { data, error } = await supabase.from('profiles').select('role').eq('id', user.id).single();
  if (error || !data) return 'viewer';
  return data.role || 'viewer';
}

// профиль: роль + флаг обязательной смены пароля
export async function getMyProfile() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { role: 'viewer', mustChange: false };
  const { data, error } = await supabase
    .from('profiles')
    .select('role, must_change_password')
    .eq('id', user.id)
    .single();
  if (error || !data) return { role: 'viewer', mustChange: false };
  return { role: data.role || 'viewer', mustChange: !!data.must_change_password };
}

// сменить собственный пароль (пользователь уже залогинен временным)
export async function changeMyPassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
}

// снять флаг must_change_password у себя (через защищённую функцию, без права менять роль)
export async function clearMustChangePassword() {
  const { error } = await supabase.rpc('clear_must_change_password');
  if (error) throw new Error(error.message);
}
