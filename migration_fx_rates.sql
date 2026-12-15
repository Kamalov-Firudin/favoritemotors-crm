-- migration_fx_rates.sql — курсы валют по месяцам для отчётов (15.12.2026)
-- Решение владельца: курс вводится ВРУЧНУЮ, раз в месяц, только админом. Автоматическое обновление — позже, если понадобится.
-- Только новая таблица. Существующие данные не меняются. Можно запускать повторно.
begin;

create table if not exists fx_rates (
  month      date primary key check (extract(day from month) = 1),  -- первое число месяца
  usd_try    numeric(12,4) check (usd_try is null or usd_try > 0),  -- сколько ₺ за 1 $
  eur_try    numeric(12,4) check (eur_try is null or eur_try > 0),  -- сколько ₺ за 1 €
  days       int,
  source     text not null default 'manual',
  final      boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table fx_rates enable row level security;

-- читать курсы могут все пользователи CRM (нужны для отчётов)
drop policy if exists fx_rates_select on fx_rates;
create policy fx_rates_select on fx_rates for select
  using (current_user_role() = any (array['admin', 'staff', 'viewer']));

-- вводить и менять курс — только админ; удалять нельзя никому (только исправить)
drop policy if exists fx_rates_insert on fx_rates;
create policy fx_rates_insert on fx_rates for insert with check (current_user_role() = 'admin');
drop policy if exists fx_rates_update on fx_rates;
create policy fx_rates_update on fx_rates for update
  using (current_user_role() = 'admin') with check (current_user_role() = 'admin');

commit;

-- Проверка: кто сможет вводить курс (должен быть только ты):
-- select email, role from profiles where role = 'admin';
