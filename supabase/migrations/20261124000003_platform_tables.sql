-- =====================================================================
-- CRAVINGS platform tables  (RUN ON PRODUCTION after 000002)
-- Additive only: new tables, plus new NULLABLE / defaulted columns on
-- existing tables, so the mobile app keeps working unchanged.
-- Convention: tables that only the server should touch have RLS on and
-- NO policies and NO client grants. The web app reaches them through
-- server routes using the service role. Tables users may read (their own
-- rows) get a select policy.
-- =====================================================================

-- ---------------------------------------------------------------------
-- A. Extra columns on existing tables
-- ---------------------------------------------------------------------
alter table public.transactions
  add column if not exists reference         text,
  add column if not exists service_category  text,
  add column if not exists provider          text,
  add column if not exists fee               numeric not null default 0,
  add column if not exists idempotency_key   text,
  add column if not exists failure_reason    text,
  add column if not exists provider_response jsonb,
  add column if not exists completed_at      timestamptz;

create unique index if not exists transactions_reference_key
  on public.transactions (reference) where reference is not null;
create unique index if not exists transactions_user_idem_key
  on public.transactions (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists transactions_user_created_idx on public.transactions (user_id, created_at desc);
create index if not exists transactions_status_idx       on public.transactions (status);
create index if not exists transactions_category_idx     on public.transactions (service_category);

-- electricity and betting orders reuse vtu_orders (service_type = 'electricity' | 'betting');
-- meter/customer details, tokens and units live in `details`.
alter table public.vtu_orders
  add column if not exists fee               numeric not null default 0,
  add column if not exists details           jsonb not null default '{}'::jsonb,
  add column if not exists provider_response jsonb,
  add column if not exists failure_reason    text,
  add column if not exists idempotency_key   text;

create unique index if not exists vtu_orders_user_idem_key
  on public.vtu_orders (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists vtu_orders_user_created_idx on public.vtu_orders (user_id, created_at desc);
create index if not exists vtu_orders_transaction_idx  on public.vtu_orders (transaction_id);

alter table public.crypto_orders
  add column if not exists fee                numeric not null default 0,
  add column if not exists deposit_address    text,
  add column if not exists tx_hash            text,
  add column if not exists quote_expires_at   timestamptz,
  add column if not exists failure_reason     text,
  add column if not exists provider_response  jsonb;

create index if not exists crypto_orders_user_created_idx on public.crypto_orders (user_id, created_at desc);

-- ---------------------------------------------------------------------
-- B. Admin roles (RBAC). profiles.is_admin stays; this adds the role.
-- ---------------------------------------------------------------------
create table if not exists public.admin_roles (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  role       text not null check (role in ('super_admin','finance','support','viewer')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

insert into public.admin_roles (user_id, role)
select id, 'super_admin' from public.profiles where is_admin
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------
-- C. Providers, services, pricing
-- ---------------------------------------------------------------------
create table if not exists public.providers (
  code                 text primary key,
  category             text not null check (category in
                         ('airtime','data','bulk_sms','crypto','electricity','betting','payment')),
  name                 text not null,
  is_active            boolean not null default true,
  priority             integer not null default 100,
  health_status        text not null default 'unknown'
                         check (health_status in ('unknown','healthy','degraded','down')),
  last_health_check_at timestamptz,
  last_error           text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create table if not exists public.provider_health_logs (
  id            bigint generated always as identity primary key,
  provider_code text not null references public.providers(code) on delete cascade,
  status        text not null check (status in ('healthy','degraded','down')),
  latency_ms    integer,
  error         text,
  checked_at    timestamptz not null default now()
);
create index if not exists provider_health_logs_idx
  on public.provider_health_logs (provider_code, checked_at desc);

create table if not exists public.services (
  code          text primary key check (code in
                  ('airtime','data','bulk_sms','crypto','electricity','betting')),
  name          text not null,
  is_enabled    boolean not null default false,
  provider_code text references public.providers(code) on delete set null,
  margin_type   text not null default 'percent' check (margin_type in ('percent','flat')),
  margin_value  numeric not null default 0 check (margin_value >= 0),
  min_amount    numeric check (min_amount is null or min_amount >= 0),
  max_amount    numeric check (max_amount is null or max_amount >= 0),
  sort_order    integer not null default 0,
  updated_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Seeded DISABLED: switch each on from the admin dashboard once its provider is configured.
insert into public.services (code, name, sort_order) values
  ('airtime',     'Airtime',      1),
  ('data',        'Data',         2),
  ('bulk_sms',    'Bulk SMS',     3),
  ('electricity', 'Electricity',  4),
  ('betting',     'Betting',      5),
  ('crypto',      'Crypto',       6)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------
-- D. Payments (Paystack deposits) and webhook idempotency
-- ---------------------------------------------------------------------
create table if not exists public.deposits (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references public.profiles(id),
  reference              text not null unique,
  amount                 numeric not null check (amount > 0),
  currency               text not null default 'NGN',
  gateway                text not null default 'paystack',
  status                 text not null default 'pending'
                           check (status in ('pending','success','failed','abandoned')),
  gateway_transaction_id text,
  channel                text,
  gateway_fee            numeric not null default 0,
  transaction_id         uuid references public.transactions(id),
  verified_at            timestamptz,
  raw_response           jsonb,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists deposits_user_created_idx on public.deposits (user_id, created_at desc);
create index if not exists deposits_status_idx       on public.deposits (status);

create table if not exists public.webhook_events (
  id              bigint generated always as identity primary key,
  provider        text not null,
  event_id        text not null,
  event_type      text,
  signature_valid boolean not null default false,
  payload         jsonb not null,
  processed_at    timestamptz,
  error           text,
  created_at      timestamptz not null default now(),
  constraint webhook_events_provider_event_key unique (provider, event_id)
);

-- ---------------------------------------------------------------------
-- E. Bulk SMS
-- ---------------------------------------------------------------------
create table if not exists public.sms_sender_ids (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id),
  sender_id          text not null check (char_length(sender_id) between 3 and 11),
  status             text not null default 'pending' check (status in ('pending','approved','rejected')),
  provider_reference text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint sms_sender_ids_user_sender_key unique (user_id, sender_id)
);

create table if not exists public.sms_campaigns (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id),
  transaction_id     uuid references public.transactions(id),
  sender_id          text not null,
  message            text not null,
  encoding           text not null default 'gsm7' check (encoding in ('gsm7','unicode')),
  segments           integer not null check (segments > 0),
  recipient_count    integer not null check (recipient_count > 0),
  unit_price         numeric not null check (unit_price >= 0),
  total_cost         numeric not null check (total_cost >= 0),
  provider           text,
  provider_reference text,
  status             text not null default 'pending'
                       check (status in ('pending','submitted','delivered','partial','failed')),
  failure_reason     text,
  idempotency_key    text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index if not exists sms_campaigns_user_idem_key
  on public.sms_campaigns (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists sms_campaigns_user_created_idx on public.sms_campaigns (user_id, created_at desc);

create table if not exists public.sms_recipients (
  id                  bigint generated always as identity primary key,
  campaign_id         uuid not null references public.sms_campaigns(id) on delete cascade,
  phone               text not null,
  status              text not null default 'pending'
                        check (status in ('pending','sent','delivered','failed')),
  provider_message_id text,
  failure_reason      text,
  delivered_at        timestamptz,
  created_at          timestamptz not null default now()
);
create index if not exists sms_recipients_campaign_idx on public.sms_recipients (campaign_id);

-- ---------------------------------------------------------------------
-- F. Crypto configuration (managed from the admin dashboard)
-- Nothing is seeded: assets and networks exist only when management adds them.
-- ---------------------------------------------------------------------
create table if not exists public.crypto_assets (
  symbol             text primary key,
  name               text not null,
  decimals           integer not null default 8 check (decimals between 0 and 18),
  is_enabled         boolean not null default false,
  buy_margin_percent  numeric not null default 0 check (buy_margin_percent >= 0),
  sell_margin_percent numeric not null default 0 check (sell_margin_percent >= 0),
  min_order_ngn      numeric check (min_order_ngn is null or min_order_ngn >= 0),
  max_order_ngn      numeric check (max_order_ngn is null or max_order_ngn >= 0),
  sort_order         integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists public.crypto_networks (
  id            uuid primary key default gen_random_uuid(),
  asset_symbol  text not null references public.crypto_assets(symbol) on delete cascade,
  code          text not null,
  name          text not null,
  is_enabled    boolean not null default false,
  confirmations integer not null default 1 check (confirmations >= 0),
  min_amount    numeric not null default 0 check (min_amount >= 0),
  requires_memo boolean not null default false,
  address_regex text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint crypto_networks_asset_code_key unique (asset_symbol, code)
);

create table if not exists public.crypto_deposit_addresses (
  id         uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.crypto_networks(id) on delete cascade,
  address    text not null,
  memo       text,
  label      text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crypto_deposit_addresses_key unique (network_id, address)
);

create table if not exists public.crypto_fees (
  id           uuid primary key default gen_random_uuid(),
  asset_symbol text not null references public.crypto_assets(symbol) on delete cascade,
  network_id   uuid references public.crypto_networks(id) on delete cascade,  -- null = all networks
  side         text not null check (side in ('buy','sell')),
  fee_type     text not null check (fee_type in ('percent','flat')),
  fee_value    numeric not null check (fee_value >= 0),
  min_fee      numeric check (min_fee is null or min_fee >= 0),
  max_fee      numeric check (max_fee is null or max_fee >= 0),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists crypto_fees_lookup_idx on public.crypto_fees (asset_symbol, side) where is_active;

alter table public.crypto_orders
  add column if not exists network_id uuid references public.crypto_networks(id);

-- ---------------------------------------------------------------------
-- G. RLS, grants, updated_at triggers for every new table
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'admin_roles','providers','provider_health_logs','services','deposits','webhook_events',
    'sms_sender_ids','sms_campaigns','sms_recipients',
    'crypto_assets','crypto_networks','crypto_deposit_addresses','crypto_fees'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;

  foreach t in array array[
    'providers','services','deposits','sms_sender_ids','sms_campaigns',
    'crypto_assets','crypto_networks','crypto_deposit_addresses','crypto_fees'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;

-- Users may read only their own rows in these four tables (writes are server-only).
grant select on public.deposits, public.sms_sender_ids, public.sms_campaigns, public.sms_recipients
  to authenticated;

drop policy if exists own_deposits on public.deposits;
create policy own_deposits on public.deposits for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_sms_sender_ids on public.sms_sender_ids;
create policy own_sms_sender_ids on public.sms_sender_ids for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_sms_campaigns on public.sms_campaigns;
create policy own_sms_campaigns on public.sms_campaigns for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_sms_recipients on public.sms_recipients;
create policy own_sms_recipients on public.sms_recipients for select to authenticated
  using (campaign_id in (select c.id from public.sms_campaigns c where c.user_id = auth.uid()));

-- Not exposed to browsers at all (server only): admin_roles, providers, provider_health_logs,
-- services (margins), webhook_events, crypto_assets, crypto_networks,
-- crypto_deposit_addresses, crypto_fees.
