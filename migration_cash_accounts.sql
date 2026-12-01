-- ═══════════════════════════════════════════════════════════════════════════
-- FavoriteMotors CRM — миграция «Кассы» (этап 2), подготовлена 30.11.2026
--
-- ТОЛЬКО ДОБАВЛЯЕТ. Ни одна существующая строка не меняется и не удаляется.
--   1) таблица cash_accounts (кассы) + 4 кассы: Наличные $/€/₺, Банк ₺ (остатки 0 до сверки 01.12)
--   2) в payments / car_expenses / office_expenses — НОВЫЕ пустые колонки account_id, method
--   3) таблица cash_transfers (перевод между кассами: сдал наличные в банк, обмен валюты)
--   4) защита: касса должна быть в той же валюте, что и операция
--   5) представление v_cash_movements — все движения денег по кассам С ДАТЫ СТАРТА кассы
--
-- Правило для старых операций и операций без кассы (зафиксировано 30.11.2026):
--   • операции ДО даты старта кассы (01.12.2026) в кассу НЕ попадают — их история
--     остаётся в «Подробно»; стартовый остаток вводится вручную после пересчёта денег;
--   • операция С 01.12 без выбранной кассы считается наличными своей валюты
--     (касса «по умолчанию»). Банк выбирается явно.
--
-- Повторный запуск безопасен (if not exists). Всё в одной транзакции: ошибка → откат всего.
-- Откат: rollback_cash_accounts.sql
-- ═══════════════════════════════════════════════════════════════════════════
begin;

-- ── 1. Кассы ────────────────────────────────────────────────────────────────
create table if not exists public.cash_accounts (
  id                   bigserial primary key,
  name                 text        not null,
  currency             text        not null check (currency in ('EUR', 'USD', 'TRY')),
  kind                 text        not null default 'cash' check (kind in ('cash', 'bank', 'card', 'other')),
  opening_balance      bigint      not null default 0,          -- ×100, вводится после пересчёта денег
  opening_date         date        not null default date '2026-12-01',
  opening_confirmed_at timestamptz,                             -- когда остаток сверен и подтверждён
  opening_confirmed_by text,                                    -- кем
  is_default           boolean     not null default false,      -- касса по умолчанию для своей валюты
  is_active            boolean     not null default true,
  sort_order           int         not null default 0,
  note                 text,
  created_at           timestamptz not null default now(),
  deleted_at           timestamptz
);
create unique index if not exists cash_accounts_one_default_per_currency
  on public.cash_accounts (currency) where is_default and deleted_at is null;
create unique index if not exists cash_accounts_name_unique
  on public.cash_accounts (lower(name)) where deleted_at is null;

alter table public.cash_accounts enable row level security;
drop policy if exists cash_accounts_sel on public.cash_accounts;
drop policy if exists cash_accounts_ins on public.cash_accounts;
drop policy if exists cash_accounts_upd on public.cash_accounts;
drop policy if exists cash_accounts_del on public.cash_accounts;
create policy cash_accounts_sel on public.cash_accounts for select using (current_user_role() = any (array['admin', 'staff', 'viewer']));
-- кассы и стартовые остатки меняет только администратор
create policy cash_accounts_ins on public.cash_accounts for insert with check (current_user_role() = 'admin');
create policy cash_accounts_upd on public.cash_accounts for update using (current_user_role() = 'admin') with check (current_user_role() = 'admin');
create policy cash_accounts_del on public.cash_accounts for delete using (current_user_role() = 'admin');
grant select, insert, update, delete on public.cash_accounts to authenticated;
grant usage on sequence public.cash_accounts_id_seq to authenticated;

insert into public.cash_accounts (name, currency, kind, is_default, sort_order)
select v.name, v.currency, v.kind, v.is_default, v.sort_order
from (values
  ('Наличные $', 'USD', 'cash', true,  10),
  ('Наличные €', 'EUR', 'cash', true,  20),
  ('Наличные ₺', 'TRY', 'cash', true,  30),
  ('Банк ₺',     'TRY', 'bank', false, 40)
) as v(name, currency, kind, is_default, sort_order)
where not exists (select 1 from public.cash_accounts a where lower(a.name) = lower(v.name) and a.deleted_at is null);

-- ── 2. Связь операций с кассой (новые пустые колонки) ──────────────────────────
alter table public.payments        add column if not exists account_id bigint references public.cash_accounts(id) on delete restrict;
alter table public.payments        add column if not exists method     text;
alter table public.car_expenses    add column if not exists account_id bigint references public.cash_accounts(id) on delete restrict;
alter table public.car_expenses    add column if not exists method     text;
alter table public.office_expenses add column if not exists account_id bigint references public.cash_accounts(id) on delete restrict;
alter table public.office_expenses add column if not exists method     text;

do $$
declare t text;
begin
  foreach t in array array['payments', 'car_expenses', 'office_expenses'] loop
    if not exists (select 1 from pg_constraint where conname = t || '_method_check') then
      execute format($c$alter table public.%I add constraint %I check (method is null or method in ('cash', 'transfer', 'card'))$c$, t, t || '_method_check');
    end if;
  end loop;
end $$;

-- ── 3. Переводы между кассами и обмен валюты ──────────────────────────────────
create table if not exists public.cash_transfers (
  id              bigserial primary key,
  transfer_date   date        not null,
  from_account_id bigint      not null references public.cash_accounts(id) on delete restrict,
  to_account_id   bigint      not null references public.cash_accounts(id) on delete restrict,
  amount_from     bigint      not null check (amount_from > 0),   -- ушло из кассы-источника, ×100
  amount_to       bigint      not null check (amount_to > 0),     -- пришло в кассу-получатель, ×100
  fx_rate         numeric(18, 8),                                 -- курс, если валюты разные
  note            text,
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  check (from_account_id <> to_account_id)
);
alter table public.cash_transfers enable row level security;
drop policy if exists cash_transfers_sel on public.cash_transfers;
drop policy if exists cash_transfers_ins on public.cash_transfers;
drop policy if exists cash_transfers_upd on public.cash_transfers;
drop policy if exists cash_transfers_del on public.cash_transfers;
create policy cash_transfers_sel on public.cash_transfers for select using (current_user_role() = any (array['admin', 'staff', 'viewer']));
create policy cash_transfers_ins on public.cash_transfers for insert with check (current_user_role() = any (array['admin', 'staff']));
create policy cash_transfers_upd on public.cash_transfers for update using (current_user_role() = any (array['admin', 'staff'])) with check (current_user_role() = any (array['admin', 'staff']));
create policy cash_transfers_del on public.cash_transfers for delete using (current_user_role() = 'admin');
grant select, insert, update, delete on public.cash_transfers to authenticated;
grant usage on sequence public.cash_transfers_id_seq to authenticated;

-- ── 4. Защита валют ─────────────────────────────────────────────────────────────
-- Касса операции должна быть в валюте операции (пока нет оплаты в другой валюте).
create or replace function public.enforce_account_currency()
returns trigger language plpgsql as $f$
declare ac text; active boolean;
begin
  if new.account_id is null then return new; end if;
  select currency, (is_active and deleted_at is null) into ac, active from public.cash_accounts where id = new.account_id;
  if ac is null then raise exception 'Касса % не найдена.', new.account_id; end if;
  if ac is distinct from new.currency then
    raise exception 'Касса в валюте %, а операция в валюте %. Выберите кассу той же валюты.', ac, new.currency;
  end if;
  if tg_op = 'INSERT' and not active then raise exception 'Касса отключена — выберите другую.'; end if;
  return new;
end $f$;

drop trigger if exists trg_payment_account_currency on public.payments;
create trigger trg_payment_account_currency before insert or update of account_id, currency on public.payments
  for each row execute function public.enforce_account_currency();
drop trigger if exists trg_car_expense_account_currency on public.car_expenses;
create trigger trg_car_expense_account_currency before insert or update of account_id, currency on public.car_expenses
  for each row execute function public.enforce_account_currency();
drop trigger if exists trg_office_expense_account_currency on public.office_expenses;
create trigger trg_office_expense_account_currency before insert or update of account_id, currency on public.office_expenses
  for each row execute function public.enforce_account_currency();

-- Перевод: в одной валюте суммы равны; в разных — нужен курс.
create or replace function public.enforce_transfer_rules()
returns trigger language plpgsql as $f$
declare cf text; ct text;
begin
  select currency into cf from public.cash_accounts where id = new.from_account_id;
  select currency into ct from public.cash_accounts where id = new.to_account_id;
  if cf = ct and new.amount_from <> new.amount_to then
    raise exception 'Перевод в одной валюте (%): ушло и пришло должно быть одинаково.', cf;
  end if;
  if cf <> ct and new.fx_rate is null then
    raise exception 'Обмен % → %: укажите курс.', cf, ct;
  end if;
  return new;
end $f$;
drop trigger if exists trg_cash_transfer_rules on public.cash_transfers;
create trigger trg_cash_transfer_rules before insert or update on public.cash_transfers
  for each row execute function public.enforce_transfer_rules();

-- ── 5. Все движения денег по кассам (только чтение) ─────────────────────────────
-- security_invoker: представление подчиняется тем же правам (RLS), что и таблицы.
create or replace view public.v_cash_movements with (security_invoker = on) as
with acc as (
  select id, currency, opening_date from public.cash_accounts where deleted_at is null
),
def as (   -- касса по умолчанию для каждой валюты
  select currency, id from public.cash_accounts where is_default and deleted_at is null
),
ops as (
  select p.paid_at as op_date, coalesce(p.account_id, d.id) as account_id, p.currency, p.amount::bigint as amount,
         case when p.kind = 'rental' and p.amount < 0 then 'refund' else 'payment' end as source,
         p.kind, p.id as source_id, p.rental_id, r.car_id, null::text as category, p.note, p.method
  from public.payments p
  join public.rentals r on r.id = p.rental_id
  left join def d on d.currency = p.currency
  where p.deleted_at is null and r.deleted_at is null
  union all
  select e.date, coalesce(e.account_id, d.id), e.currency, -e.amount, 'car_expense', null, e.id, null, e.car_id, e.category,
         coalesce(e.description, '') || coalesce(' · ' || e.note, ''), e.method
  from public.car_expenses e left join def d on d.currency = e.currency
  where e.deleted_at is null
  union all
  select e.date, coalesce(e.account_id, d.id), e.currency, -e.amount, 'office_expense', null, e.id, null, null, e.category,
         coalesce(e.description, '') || coalesce(' · ' || e.note, ''), e.method
  from public.office_expenses e left join def d on d.currency = e.currency
  where e.deleted_at is null
  union all
  select t.transfer_date, t.from_account_id, a.currency, -t.amount_from, 'transfer_out', null, t.id, null, null, null, t.note, null
  from public.cash_transfers t join public.cash_accounts a on a.id = t.from_account_id
  where t.deleted_at is null
  union all
  select t.transfer_date, t.to_account_id, a.currency, t.amount_to, 'transfer_in', null, t.id, null, null, null, t.note, null
  from public.cash_transfers t join public.cash_accounts a on a.id = t.to_account_id
  where t.deleted_at is null
)
select o.*
from ops o
join acc on acc.id = o.account_id
where o.op_date >= acc.opening_date;   -- до старта кассы — не в кассе

grant select on public.v_cash_movements to authenticated;

-- ── Проверка результата ─────────────────────────────────────────────────────────
select 'касса' as what, name || ' (' || currency || ', ' || kind || case when is_default then ', по умолчанию' else '' end || ')' as detail
from public.cash_accounts where deleted_at is null
union all
select 'колонка', table_name || '.' || column_name
from information_schema.columns
where table_schema = 'public' and column_name in ('account_id', 'method') and table_name in ('payments', 'car_expenses', 'office_expenses')
union all
select 'таблица', 'cash_transfers' where to_regclass('public.cash_transfers') is not null
union all
select 'представление', 'v_cash_movements' where to_regclass('public.v_cash_movements') is not null;

commit;
