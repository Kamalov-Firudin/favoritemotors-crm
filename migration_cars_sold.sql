-- migration_cars_sold.sql — статус «Продана» для машин (15.12.2026)
-- Только добавление: новые поля и расширение списка статусов. Существующие данные не меняются.
-- Всё в одной транзакции: если любой шаг упадёт, база останется как была.
begin;

alter table cars
  add column if not exists sold_at       date,
  add column if not exists sale_price    bigint,   -- в минорных единицах (×100), как purchase_price
  add column if not exists sale_currency text;

alter table cars drop constraint if exists cars_sale_currency_check;
alter table cars add constraint cars_sale_currency_check
  check (sale_currency is null or sale_currency in ('EUR', 'USD', 'TRY'));

-- список статусов: было free / maintenance / hidden → добавляется sold
alter table cars drop constraint if exists cars_status_check;
alter table cars add constraint cars_status_check
  check (status in ('free', 'maintenance', 'hidden', 'sold'));

-- у проданной машины обязательна дата продажи
alter table cars drop constraint if exists cars_sold_date_check;
alter table cars add constraint cars_sold_date_check
  check (status <> 'sold' or sold_at is not null);

commit;

-- Проверка (должно вернуть 3 строки с новыми полями):
-- select column_name, data_type from information_schema.columns
--  where table_name = 'cars' and column_name in ('sold_at','sale_price','sale_currency');
