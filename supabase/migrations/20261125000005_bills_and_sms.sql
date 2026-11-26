-- =====================================================================
-- CRAVINGS electricity, betting and bulk SMS  (RUN after 000004)
-- These services reuse the airtime/data machinery: vtu_orders, purchase_attempts,
-- provider_services, provider_products and the reconciler. Additive only.
-- =====================================================================

-- A. provider_products can describe more than networks ------------------------
-- `network` now means "the thing being bought from": a mobile network, a DisCo
-- (ikedc, aedc, ...), a betting operator (bet9ja, ...) or 'any' for SMS.
-- `variant` is the meter type (prepaid / postpaid) for electricity, '' otherwise.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.provider_products'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) like '%service_code%' or pg_get_constraintdef(oid) like '%network%')
  loop
    execute format('alter table public.provider_products drop constraint %I', c.conname);
  end loop;
  for c in
    select conname from pg_constraint
    where conrelid = 'public.provider_products'::regclass and contype = 'u'
  loop
    execute format('alter table public.provider_products drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.provider_products
  add column if not exists variant text not null default '';
alter table public.provider_products
  add constraint provider_products_service_code_check
    check (service_code in ('airtime','data','electricity','betting','bulk_sms'));
alter table public.provider_products
  add constraint provider_products_key
    unique (provider_code, service_code, network, variant, product_code);

-- B. Service settings -----------------------------------------------------------
-- electricity / betting: margin_type + margin_value is the customer FEE added on top of the amount.
-- bulk_sms: unit_price is the price per SMS segment per recipient.
alter table public.services
  add column if not exists unit_price numeric check (unit_price is null or unit_price >= 0);

update public.services set min_amount = 500, max_amount = 200000 where code = 'electricity' and min_amount is null;
update public.services set min_amount = 100, max_amount = 100000 where code = 'betting'     and min_amount is null;

-- C. Providers and priorities ------------------------------------------------------
insert into public.providers (code, name) values ('termii', 'Termii') on conflict (code) do nothing;

-- Inlomax is not listed for electricity (its electricity API is not verified yet) and VTpass does not
-- offer betting funding, so betting has a single provider for now.
insert into public.provider_services (provider_code, service_code, priority) values
  ('vtpass', 'electricity', 1), ('vtung', 'electricity', 2),
  ('vtung',  'betting',     1),
  ('termii', 'bulk_sms',    1)
on conflict do nothing;

-- D. Sender ID requests carry what the provider asks for --------------------------------
alter table public.sms_sender_ids
  add column if not exists use_case text,
  add column if not exists company  text;
