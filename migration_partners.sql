-- migration_partners.sql — распределение прибыли и рассрочки машин (16.12.2026)
-- Решения владельца: Инвестор (покупает машины) 70%, Партнёр (ведёт бизнес) 30%;
-- распределение с декабря 2026; выплаты и платежи по рассрочкам вносятся ВРУЧНУЮ.
-- Только добавление: 3 новые таблицы + в представление v_cash_movements добавляются выплаты.
-- Существующие данные не меняются. Всё в одной транзакции. Откат — rollback_partners.sql.
begin;

-- ── 1. Доли ──────────────────────────────────────────────────────────────────────
create table if not exists public.partners (
  id         bigserial primary key,
  role       text not null unique check (role in ('investor', 'partner')),
  title      text not null,                       -- как показывать: «Инвестор», «Партнёр»
  share_pct  numeric(5,2) not null check (share_pct > 0 and share_pct <= 100),
  sort_order int not null default 0
);
insert into public.partners (role, title, share_pct, sort_order) values
  ('investor', 'Инвестор', 70, 1),
  ('partner',  'Партнёр',  30, 2)
on conflict (role) do nothing;

-- ── 2. Рассрочки машин ───────────────────────────────────────────────────────────
create table if not exists public.installments (
  id                 bigserial primary key,
  car_id             bigint not null references public.cars(id) on delete restrict,
  seller             text,
  total_amount       bigint not null check (total_amount > 0),       -- цена по договору, ×100
  currency           text not null check (currency in ('EUR', 'USD', 'TRY')),
  down_payment       bigint not null default 0 check (down_payment >= 0),
  down_date          date,
  payments_count     int not null check (payments_count > 0),
  payment_amount     bigint not null check (payment_amount > 0),
  first_payment_date date not null,
  paid_before        int not null default 0 check (paid_before >= 0), -- платежей, оплаченных до CRM
  payer              text not null default 'investor' check (payer in ('investor', 'partner', 'business')),
  note               text,
  created_at         timestamptz not null default now(),
  deleted_at         timestamptz
);
create unique index if not exists installments_one_per_car on public.installments(car_id) where deleted_at is null;

-- ── 3. Выплаты партнёрам и платежи по рассрочкам ────────────────────────────────
create table if not exists public.partner_payouts (
  id             bigserial primary key,
  pay_date       date not null,
  month          date not null check (extract(day from month) = 1), -- за какой месяц прибыли
  partner_id     bigint not null references public.partners(id) on delete restrict,
  kind           text not null check (kind in ('payout', 'installment')),
  installment_id bigint references public.installments(id) on delete restrict,
  amount         bigint not null check (amount > 0),
  currency       text not null check (currency in ('EUR', 'USD', 'TRY')),
  account_id     bigint references public.cash_accounts(id) on delete restrict,
  from_share     boolean not null default true,   -- false = из общих денег, не из доли
  note           text,
  created_at     timestamptz not null default now(),
  created_by     text,
  deleted_at     timestamptz,
  check (kind <> 'installment' or installment_id is not null)
);

drop trigger if exists trg_payout_account_currency on public.partner_payouts;
create trigger trg_payout_account_currency before insert or update of account_id, currency on public.partner_payouts
  for each row execute function public.enforce_account_currency();

-- ── 4. Права: смотрят все, вносят и меняют — только админ; удаление — мягкое ──
alter table public.partners enable row level security;
alter table public.installments enable row level security;
alter table public.partner_payouts enable row level security;

drop policy if exists partners_sel on public.partners;
create policy partners_sel on public.partners for select using (current_user_role() = any (array['admin', 'staff', 'viewer']));
drop policy if exists partners_upd on public.partners;
create policy partners_upd on public.partners for update using (current_user_role() = 'admin') with check (current_user_role() = 'admin');

drop policy if exists installments_sel on public.installments;
create policy installments_sel on public.installments for select using (current_user_role() = any (array['admin', 'staff', 'viewer']));
drop policy if exists installments_ins on public.installments;
create policy installments_ins on public.installments for insert with check (current_user_role() = 'admin');
drop policy if exists installments_upd on public.installments;
create policy installments_upd on public.installments for update using (current_user_role() = 'admin') with check (current_user_role() = 'admin');

drop policy if exists partner_payouts_sel on public.partner_payouts;
create policy partner_payouts_sel on public.partner_payouts for select using (current_user_role() = any (array['admin', 'staff', 'viewer']));
drop policy if exists partner_payouts_ins on public.partner_payouts;
create policy partner_payouts_ins on public.partner_payouts for insert with check (current_user_role() = 'admin');
drop policy if exists partner_payouts_upd on public.partner_payouts;
create policy partner_payouts_upd on public.partner_payouts for update using (current_user_role() = 'admin') with check (current_user_role() = 'admin');

grant select, insert, update on public.partners, public.installments, public.partner_payouts to authenticated;
grant usage on sequence public.installments_id_seq, public.partner_payouts_id_seq to authenticated;

-- ── 5. Касса: выплаты уходят из кассы (source = 'payout' / 'installment_payment') ──
-- То же представление, что в migration_cash_accounts.sql, + последняя ветка union.
create or replace view public.v_cash_movements with (security_invoker = on) as
with acc as (
  select id, currency, opening_date from public.cash_accounts where deleted_at is null
),
def as (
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
  union all
  select x.pay_date, coalesce(x.account_id, d.id), x.currency, -x.amount,
         case when x.kind = 'installment' then 'installment_payment' else 'payout' end, x.kind, x.id, null,
         c.id, pr.title, x.note, null   -- c.id: тот же тип, что car_id в остальных ветках (тип колонки представления не меняется)
  from public.partner_payouts x
  join public.partners pr on pr.id = x.partner_id
  left join public.installments i on i.id = x.installment_id
  left join public.cars c on c.id = i.car_id
  left join def d on d.currency = x.currency
  where x.deleted_at is null
)
select o.*
from ops o
join acc on acc.id = o.account_id
where o.op_date >= acc.opening_date;

grant select on public.v_cash_movements to authenticated;

commit;

notify pgrst, 'reload schema';

-- Проверка: select role, title, share_pct from partners order by sort_order;  → Инвестор 70, Партнёр 30
