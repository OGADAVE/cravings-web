-- =====================================================================
-- CRAVINGS multi-provider routing  (RUN ON PRODUCTION after 000003)
-- Additive. Adds: provider priorities per service, a product catalog with
-- provider costs, canonical data plans, and an attempt log that records
-- every request sent to a provider BEFORE it is sent.
-- =====================================================================

-- A. Providers can serve several services -------------------------------
alter table public.providers alter column category drop not null;
alter table public.providers
  add column if not exists consecutive_failures integer not null default 0,
  add column if not exists circuit_open_until   timestamptz;

insert into public.providers (code, name) values
  ('vtpass',  'VTpass'),
  ('inlomax', 'Inlomax'),
  ('vtung',   'VTU.ng')
on conflict (code) do nothing;

-- priority 1 = primary, 2 = secondary, 3 = tertiary. One provider per slot per service.
create table if not exists public.provider_services (
  provider_code text not null references public.providers(code) on delete cascade,
  service_code  text not null references public.services(code) on delete cascade,
  priority      integer not null check (priority between 1 and 9),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (provider_code, service_code),
  unique (service_code, priority)
);

-- PLACEHOLDER ORDER (the order you listed them). Change it from the admin dashboard or with an
-- update once you have compared real costs. Services stay switched off until you enable them.
insert into public.provider_services (provider_code, service_code, priority) values
  ('vtpass',  'airtime', 1), ('inlomax', 'airtime', 2), ('vtung', 'airtime', 3),
  ('vtpass',  'data',    1), ('inlomax', 'data',    2), ('vtung', 'data',    3)
on conflict do nothing;

alter table public.services
  add column if not exists routing_strategy text not null default 'priority'
    check (routing_strategy in ('priority','cheapest')),
  add column if not exists max_attempts integer not null default 3 check (max_attempts between 1 and 5);

-- B. Canonical data plans (what the customer sees) ------------------------
create table if not exists public.data_plans (
  id            uuid primary key default gen_random_uuid(),
  network       text not null check (network in ('mtn','glo','airtel','9mobile')),
  plan_type     text not null default 'standard',
  size_mb       integer not null check (size_mb > 0),
  validity_days integer not null check (validity_days > 0),
  name          text not null,
  selling_price numeric not null check (selling_price >= 0),
  is_active     boolean not null default false,   -- created inactive; an admin reviews and switches on
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (network, plan_type, size_mb, validity_days)
);

-- C. Each provider's own product + what it costs us -------------------------
create table if not exists public.provider_products (
  id               uuid primary key default gen_random_uuid(),
  provider_code    text not null references public.providers(code) on delete cascade,
  service_code     text not null check (service_code in ('airtime','data')),
  network          text not null check (network in ('mtn','glo','airtel','9mobile')),
  product_code     text not null,                -- the provider's own identifier
  name             text,
  cost_price       numeric check (cost_price is null or cost_price >= 0),   -- data: price the provider charges us
  discount_percent numeric not null default 0 check (discount_percent >= 0 and discount_percent < 100), -- airtime
  data_plan_id     uuid references public.data_plans(id) on delete set null,
  is_available     boolean not null default true,
  last_synced_at   timestamptz,
  raw              jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (provider_code, service_code, network, product_code)
);
create index if not exists provider_products_plan_idx
  on public.provider_products (data_plan_id) where data_plan_id is not null;

-- D. Orders carry what routing needs ------------------------------------------
alter table public.vtu_orders
  add column if not exists network      text,
  add column if not exists data_plan_id uuid references public.data_plans(id),
  add column if not exists cost         numeric,
  add column if not exists lock_until   timestamptz;   -- one worker at a time per order

-- E. Attempt log: written BEFORE each provider call -------------------------------
-- status: submitting (row written, request not yet answered) | processing (accepted, not final)
--         unknown (no usable answer) | success | failed (provider CONFIRMED nothing was delivered)
-- An order may only be refunded or sent to another provider when none of its attempts is
-- submitting / processing / unknown / success. The application enforces this; see orchestrator.ts.
create table if not exists public.purchase_attempts (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.vtu_orders(id),
  provider_code      text not null references public.providers(code),
  attempt_no         integer not null check (attempt_no > 0),
  request_ref        text not null unique,        -- our reference sent to the provider
  provider_reference text,
  status             text not null default 'submitting'
                       check (status in ('submitting','processing','unknown','success','failed')),
  cost               numeric,
  http_status        integer,
  request            jsonb,
  response           jsonb,
  failure_reason     text,
  check_count        integer not null default 0,
  next_check_at      timestamptz,
  submitted_at       timestamptz not null default now(),
  resolved_at        timestamptz,
  unique (order_id, attempt_no)
);
create index if not exists purchase_attempts_open_idx
  on public.purchase_attempts (next_check_at) where status in ('submitting','processing','unknown');
create index if not exists purchase_attempts_provider_ref_idx
  on public.purchase_attempts (provider_reference) where provider_reference is not null;

-- F. RLS: all server-only (no policies, no client grants) -----------------------------
do $$
declare t text;
begin
  foreach t in array array['provider_services','data_plans','provider_products','purchase_attempts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;

  foreach t in array array['provider_services','data_plans','provider_products'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;
