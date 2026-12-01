-- ═══════════════════════════════════════════════════════════════════════════
-- ОТКАТ миграции «Кассы» (migration_cash_accounts.sql)
-- Удаляет ТОЛЬКО то, что добавила миграция. Старые данные (аренды, платежи, расходы) не трогает.
-- ВНИМАНИЕ: если после миграции уже вносились переводы между кассами или у операций выбиралась касса,
-- эти НОВЫЕ сведения пропадут. Сами платежи и расходы останутся.
-- ═══════════════════════════════════════════════════════════════════════════
begin;

drop view if exists public.v_cash_movements;

drop trigger if exists trg_payment_account_currency      on public.payments;
drop trigger if exists trg_car_expense_account_currency  on public.car_expenses;
drop trigger if exists trg_office_expense_account_currency on public.office_expenses;
drop trigger if exists trg_cash_transfer_rules           on public.cash_transfers;
drop function if exists public.enforce_account_currency();
drop function if exists public.enforce_transfer_rules();

drop table if exists public.cash_transfers;

alter table public.payments        drop constraint if exists payments_method_check;
alter table public.car_expenses    drop constraint if exists car_expenses_method_check;
alter table public.office_expenses drop constraint if exists office_expenses_method_check;
alter table public.payments        drop column if exists account_id, drop column if exists method;
alter table public.car_expenses    drop column if exists account_id, drop column if exists method;
alter table public.office_expenses drop column if exists account_id, drop column if exists method;

drop table if exists public.cash_accounts;

select 'откат выполнен' as status,
       (select count(*) from information_schema.columns where table_schema = 'public' and column_name in ('account_id', 'method')) as remaining_columns;

commit;
