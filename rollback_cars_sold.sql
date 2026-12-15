-- rollback_cars_sold.sql — откат migration_cars_sold.sql. Сначала верните проданным машинам другой статус:
--   update cars set status = 'hidden' where status = 'sold';
begin;
alter table cars drop constraint if exists cars_sold_date_check;
alter table cars drop constraint if exists cars_status_check;
alter table cars add constraint cars_status_check check (status in ('free', 'maintenance', 'hidden'));
-- поля sold_at / sale_price / sale_currency оставляем: удалять данные не нужно
commit;
