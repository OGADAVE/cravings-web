-- =====================================================================
-- CRAVINGS baseline schema
-- Reconstructed from the schema export of project cravingsApp (2026-11-24).
-- This is ALREADY LIVE in production. Do NOT run it there.
-- Purpose: version control + rebuilding staging/dev databases.
-- If you use the Supabase CLI against production, mark it applied:
--   supabase migration repair --status applied 20261124000001
-- Not captured by the export: indexes (other than pk/unique), identity
-- details, grants. Check these in the dashboard if you need an exact copy.
-- =====================================================================

create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  full_name     text,
  phone         text unique,
  referral_code text not null unique default substr(md5((random())::text), 1, 8),
  referred_by   uuid references public.profiles(id),
  kyc_tier      integer not null default 0,
  kyc_status    text not null default 'none',
  is_admin      boolean not null default false,
  is_suspended  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.wallets (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,
  currency       text not null,
  balance        numeric not null default 0 constraint wallets_balance_check check (balance >= 0),
  locked_balance numeric not null default 0 constraint wallets_locked_balance_check check (locked_balance >= 0),
  updated_at     timestamptz not null default now(),
  constraint wallets_user_id_currency_key unique (user_id, currency)
);

create table public.transactions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id),
  type       text not null,
  status     text not null default 'pending',
  amount     numeric not null,
  currency   text not null,
  metadata   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ledger_entries (
  id             bigint generated always as identity primary key,
  wallet_id      uuid not null references public.wallets(id),
  direction      text not null check (direction in ('debit','credit')),
  amount         numeric not null check (amount > 0),
  balance_after  numeric not null,
  reference_type text not null,
  reference_id   uuid,
  memo           text,
  created_at     timestamptz not null default now()
);

create table public.crypto_orders (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id),
  transaction_id  uuid references public.transactions(id),
  side            text not null check (side in ('buy','sell','swap')),
  asset           text not null,
  network         text,
  amount_crypto   numeric,
  amount_fiat     numeric,
  rate            numeric,
  bybit_order_id  text,
  status          text not null default 'pending',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table public.vtu_orders (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id),
  transaction_id     uuid references public.transactions(id),
  service_type       text not null,
  provider           text not null,
  recipient          text not null,
  amount             numeric not null,
  provider_reference text,
  status             text not null default 'pending',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table public.kyc_submissions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id),
  tier        integer not null,
  documents   jsonb not null default '[]'::jsonb,
  status      text not null default 'pending',
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at  timestamptz not null default now()
);

create table public.referrals (
  id                    uuid primary key default gen_random_uuid(),
  referrer_id           uuid not null references public.profiles(id),
  referred_id           uuid not null unique references public.profiles(id),
  bonus_amount          numeric not null default 0,
  bonus_status          text not null default 'pending',
  source_transaction_id uuid references public.transactions(id),
  created_at            timestamptz not null default now()
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id),
  type       text not null,
  title      text not null,
  body       text,
  read       boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.admin_logs (
  id           bigint generated always as identity primary key,
  admin_id     uuid not null references public.profiles(id),
  action       text not null,
  target_table text not null,
  target_id    text not null,
  before       jsonb,
  after        jsonb,
  created_at   timestamptz not null default now()
);

-- RLS -----------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.wallets         enable row level security;
alter table public.transactions    enable row level security;
alter table public.ledger_entries  enable row level security;
alter table public.crypto_orders   enable row level security;
alter table public.vtu_orders      enable row level security;
alter table public.kyc_submissions enable row level security;
alter table public.referrals       enable row level security;
alter table public.notifications   enable row level security;
alter table public.admin_logs      enable row level security;

create policy own_profile        on public.profiles for select using (auth.uid() = id);
create policy own_profile_update on public.profiles for update using (auth.uid() = id);
create policy own_wallets        on public.wallets for select using (auth.uid() = user_id);
create policy own_ledger         on public.ledger_entries for select
  using (wallet_id in (select w.id from public.wallets w where w.user_id = auth.uid()));
create policy own_transactions   on public.transactions for select using (auth.uid() = user_id);
create policy own_crypto_orders  on public.crypto_orders for select using (auth.uid() = user_id);
create policy own_vtu_orders     on public.vtu_orders for select using (auth.uid() = user_id);
create policy own_kyc            on public.kyc_submissions for select using (auth.uid() = user_id);
create policy own_referrals      on public.referrals for select
  using (auth.uid() = referrer_id or auth.uid() = referred_id);
create policy own_notifications        on public.notifications for select using (auth.uid() = user_id);
create policy own_notifications_update on public.notifications for update using (auth.uid() = user_id);

-- Functions + trigger (live versions) ----------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_referrer uuid;
  v_code text := nullif(trim(new.raw_user_meta_data->>'referral_code'), '');
begin
  if v_code is not null then
    select id into v_referrer from profiles
    where lower(referral_code) = lower(v_code) limit 1;
  end if;

  insert into profiles (id, full_name, phone, referred_by)
  values (new.id, new.raw_user_meta_data->>'full_name',
          nullif(new.raw_user_meta_data->>'phone', ''), v_referrer);

  insert into wallets (user_id, currency)
  select new.id, c from unnest(array['NGN','USDT','BTC','ETH']) as c;

  if v_referrer is not null then
    insert into referrals (referrer_id, referred_id) values (v_referrer, new.id);
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.post_ledger_entry(
  p_wallet_id uuid, p_direction text, p_amount numeric,
  p_reference_type text, p_reference_id uuid, p_memo text default null)
returns numeric language plpgsql security definer set search_path to 'public' as $$
declare
  v_current_balance numeric;
  v_new_balance numeric;
begin
  if p_amount <= 0 then
    raise exception 'Ledger amount must be positive, got %', p_amount;
  end if;

  select balance into v_current_balance from wallets where id = p_wallet_id for update;
  if not found then
    raise exception 'Wallet % not found', p_wallet_id;
  end if;

  if p_direction = 'debit' then
    v_new_balance := v_current_balance - p_amount;
    if v_new_balance < 0 then
      raise exception 'Insufficient balance in wallet %: have %, need %',
        p_wallet_id, v_current_balance, p_amount;
    end if;
  elsif p_direction = 'credit' then
    v_new_balance := v_current_balance + p_amount;
  else
    raise exception 'Invalid direction: %', p_direction;
  end if;

  update wallets set balance = v_new_balance, updated_at = now() where id = p_wallet_id;

  insert into ledger_entries (wallet_id, direction, amount, balance_after, reference_type, reference_id, memo)
  values (p_wallet_id, p_direction, p_amount, v_new_balance, p_reference_type, p_reference_id, p_memo);

  return v_new_balance;
end;
$$;

create or replace function public.transfer_between_wallets(
  p_from_wallet_id uuid, p_to_wallet_id uuid, p_amount numeric,
  p_reference_type text, p_reference_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform post_ledger_entry(p_from_wallet_id, 'debit',  p_amount, p_reference_type, p_reference_id, 'transfer out');
  perform post_ledger_entry(p_to_wallet_id,   'credit', p_amount, p_reference_type, p_reference_id, 'transfer in');
end;
$$;
