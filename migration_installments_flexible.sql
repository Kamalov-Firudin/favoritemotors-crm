-- migration_installments_flexible.sql — 16.12.2026
-- Рассрочка «Свободные платежи»: фиксированная сумма по договору и срок «выплатить до»,
-- платежи любой суммы в любой месяц. Существующие рассрочки остаются «фиксированными».
-- Ничего не удаляет. Выполнять один раз в Supabase → SQL Editor.

begin;

alter table public.installments
  add column if not exists kind text not null default 'fixed',
  add column if not exists due_date date,                                   -- «выплатить до» (для свободных)
  add column if not exists paid_before_amount bigint not null default 0;    -- оплачено суммой до CRM (для свободных), ×100

alter table public.installments drop constraint if exists installments_kind_check;
alter table public.installments add constraint installments_kind_check check (kind in ('fixed', 'flexible'));

alter table public.installments drop constraint if exists installments_paid_before_amount_check;
alter table public.installments add constraint installments_paid_before_amount_check check (paid_before_amount >= 0);

-- для свободных рассрочек количество/сумма платежа/дата первого платежа не нужны
alter table public.installments alter column payments_count drop not null;
alter table public.installments alter column payment_amount drop not null;
alter table public.installments alter column first_payment_date drop not null;

-- но для каждого вида обязательные поля проверяются
alter table public.installments drop constraint if exists installments_kind_fields_check;
alter table public.installments add constraint installments_kind_fields_check check (
  (kind = 'fixed' and payments_count is not null and payment_amount is not null and first_payment_date is not null)
  or (kind = 'flexible' and due_date is not null)
);

commit;

notify pgrst, 'reload schema';

-- Проверка: должно вернуть kind = fixed у всех существующих строк
-- select id, car_id, kind, due_date, paid_before_amount from public.installments;
