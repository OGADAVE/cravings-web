-- =====================================================================
-- CRAVINGS crypto + admin tools  (RUN after 000005)
-- Money-moving steps are single SQL functions so every leg commits together or not at all.
-- All functions are server-only (service_role). Additive; mobile app unaffected.
-- =====================================================================

-- A. Crypto configuration -------------------------------------------------------
-- pricing_mode 'manual': buy_rate_ngn / sell_rate_ngn are the final NGN prices per unit (use for USDT).
-- pricing_mode 'market': price = reference USD price x USDT NGN rate, adjusted by the margins below.
-- The base asset must be called USDT and use manual pricing; market assets are priced off it.
alter table public.crypto_assets
  add column if not exists pricing_mode    text not null default 'market' check (pricing_mode in ('market','manual')),
  add column if not exists ref_symbol      text,
  add column if not exists manual_usd_price numeric check (manual_usd_price is null or manual_usd_price > 0),
  add column if not exists buy_rate_ngn    numeric check (buy_rate_ngn is null or buy_rate_ngn > 0),
  add column if not exists sell_rate_ngn   numeric check (sell_rate_ngn is null or sell_rate_ngn > 0),
  add column if not exists buy_enabled     boolean not null default true,
  add column if not exists sell_enabled    boolean not null default true,
  add column if not exists deposit_enabled boolean not null default true,
  add column if not exists withdraw_enabled boolean not null default true;

-- Fees: buy/sell fees are charged in NGN (percent of the trade value, or a flat NGN amount).
-- withdrawal fees are charged in the asset itself (flat units, or percent of the amount).
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.crypto_fees'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%side%'
  loop execute format('alter table public.crypto_fees drop constraint %I', c.conname); end loop;
end $$;
alter table public.crypto_fees add constraint crypto_fees_side_check check (side in ('buy','sell','withdrawal'));

alter table public.services add column if not exists min_kyc_tier integer not null default 0 check (min_kyc_tier >= 0);

-- B. Quotes: the price is fixed on the server, never taken from the browser --------------
create table if not exists public.crypto_quotes (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id),
  asset         text not null references public.crypto_assets(symbol),
  side          text not null check (side in ('buy','sell')),
  amount_crypto numeric not null check (amount_crypto > 0),
  amount_ngn    numeric not null check (amount_ngn > 0),   -- trade value before fee
  fee_ngn       numeric not null default 0 check (fee_ngn >= 0),
  total_ngn     numeric not null check (total_ngn > 0),    -- buy: paid (value + fee). sell: received (value - fee)
  rate          numeric not null check (rate > 0),         -- NGN per unit
  expires_at    timestamptz not null,
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists crypto_quotes_user_idx on public.crypto_quotes (user_id, created_at desc);

alter table public.crypto_orders add column if not exists quote_id uuid unique references public.crypto_quotes(id);

-- C. Deposits and withdrawals (reviewed by an admin) ----------------------------------------
create table if not exists public.crypto_transfers (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id),
  direction      text not null check (direction in ('deposit','withdrawal')),
  asset          text not null references public.crypto_assets(symbol),
  network_id     uuid not null references public.crypto_networks(id),
  amount         numeric not null check (amount > 0),
  fee            numeric not null default 0 check (fee >= 0),     -- withdrawals: in asset units, debited on top of amount
  address        text,
  memo           text,
  tx_hash        text,
  status         text not null default 'pending' check (status in ('pending','completed','rejected')),
  admin_note     text,
  reviewed_by    uuid references public.profiles(id),
  reviewed_at    timestamptz,
  transaction_id uuid references public.transactions(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- one transaction hash can only ever back one deposit
create unique index if not exists crypto_transfers_deposit_hash_key
  on public.crypto_transfers (network_id, lower(tx_hash)) where direction = 'deposit' and tx_hash is not null;
create index if not exists crypto_transfers_user_idx on public.crypto_transfers (user_id, created_at desc);
create index if not exists crypto_transfers_pending_idx on public.crypto_transfers (created_at) where status = 'pending';

alter table public.crypto_quotes    enable row level security;
alter table public.crypto_transfers enable row level security;
revoke all on public.crypto_quotes, public.crypto_transfers from anon, authenticated;
grant select on public.crypto_transfers to authenticated;
drop policy if exists own_crypto_transfers on public.crypto_transfers;
create policy own_crypto_transfers on public.crypto_transfers for select to authenticated using (auth.uid() = user_id);

drop trigger if exists crypto_transfers_set_updated_at on public.crypto_transfers;
create trigger crypto_transfers_set_updated_at before update on public.crypto_transfers
  for each row execute function public.set_updated_at();

-- D. Money-moving functions -------------------------------------------------------------------

-- Buy or sell at a locked quote: both wallet legs, the order and the transaction in ONE transaction.
create or replace function public.execute_crypto_swap(p_user uuid, p_quote uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  q public.crypto_quotes%rowtype;
  v_existing uuid; v_order uuid := gen_random_uuid(); v_tx uuid; v_ngn uuid; v_asset uuid;
begin
  select * into q from crypto_quotes where id = p_quote and user_id = p_user for update;
  if not found then raise exception 'Quote not found'; end if;

  select id into v_existing from crypto_orders where quote_id = p_quote;
  if found then return v_existing; end if;                       -- replay: same order, nothing moves twice
  if q.expires_at < now() then raise exception 'Quote expired'; end if;

  insert into wallets (user_id, currency) values (p_user, 'NGN') on conflict (user_id, currency) do nothing;
  insert into wallets (user_id, currency) values (p_user, q.asset) on conflict (user_id, currency) do nothing;
  select id into v_ngn   from wallets where user_id = p_user and currency = 'NGN';
  select id into v_asset from wallets where user_id = p_user and currency = q.asset;

  insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, fee, idempotency_key, completed_at, metadata)
  values (p_user, 'crypto_' || q.side, 'success', q.total_ngn, 'NGN',
          'CRV-CRY-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)),
          'crypto', 'internal', q.fee_ngn, p_quote::text, now(),
          jsonb_build_object('asset', q.asset, 'amount_crypto', q.amount_crypto, 'rate', q.rate))
  returning id into v_tx;

  insert into crypto_orders (id, user_id, transaction_id, side, asset, amount_crypto, amount_fiat, rate, fee, status, quote_id)
  values (v_order, p_user, v_tx, q.side, q.asset, q.amount_crypto, q.amount_ngn, q.rate, q.fee_ngn, 'completed', p_quote);

  if q.side = 'buy' then
    perform post_ledger_entry(v_ngn,   'debit',  q.total_ngn,     'crypto_buy', v_order, 'Buy ' || q.asset);
    perform post_ledger_entry(v_asset, 'credit', q.amount_crypto, 'crypto_buy', v_order, 'Buy ' || q.asset);
  else
    perform post_ledger_entry(v_asset, 'debit',  q.amount_crypto, 'crypto_sell', v_order, 'Sell ' || q.asset);
    perform post_ledger_entry(v_ngn,   'credit', q.total_ngn,     'crypto_sell', v_order, 'Sell ' || q.asset);
  end if;

  update crypto_quotes set used_at = now() where id = p_quote;
  return v_order;
end;
$$;

-- A customer asks to send crypto out. The asset (amount + fee) is debited immediately; an admin sends it.
create or replace function public.request_crypto_withdrawal(
  p_user uuid, p_asset text, p_network uuid, p_amount numeric, p_fee numeric, p_address text, p_memo text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid := gen_random_uuid(); v_wallet uuid; v_tx uuid;
begin
  if p_amount <= 0 or p_fee < 0 then raise exception 'Invalid amount'; end if;
  insert into wallets (user_id, currency) values (p_user, p_asset) on conflict (user_id, currency) do nothing;
  select id into v_wallet from wallets where user_id = p_user and currency = p_asset;

  insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, idempotency_key, metadata)
  values (p_user, 'crypto_withdrawal', 'pending', p_amount, p_asset,
          'CRV-WDR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), 'crypto', 'manual', v_id::text,
          jsonb_build_object('address', p_address, 'fee', p_fee))
  returning id into v_tx;

  insert into crypto_transfers (id, user_id, direction, asset, network_id, amount, fee, address, memo, transaction_id)
  values (v_id, p_user, 'withdrawal', p_asset, p_network, p_amount, p_fee, p_address, p_memo, v_tx);

  perform post_ledger_entry(v_wallet, 'debit', p_amount + p_fee, 'crypto_withdrawal', v_id, 'Withdrawal ' || p_asset);
  return v_id;
end;
$$;

-- A customer reports an on-chain deposit; it only credits once an admin confirms it.
create or replace function public.create_crypto_deposit(
  p_user uuid, p_asset text, p_network uuid, p_amount numeric, p_tx_hash text, p_address text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid := gen_random_uuid(); v_tx uuid;
begin
  insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, idempotency_key, metadata)
  values (p_user, 'crypto_deposit', 'pending', p_amount, p_asset,
          'CRV-DEP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), 'crypto', 'manual', v_id::text,
          jsonb_build_object('tx_hash', p_tx_hash))
  returning id into v_tx;
  insert into crypto_transfers (id, user_id, direction, asset, network_id, amount, address, tx_hash, transaction_id)
  values (v_id, p_user, 'deposit', p_asset, p_network, p_amount, p_address, p_tx_hash, v_tx);
  return v_id;
end;
$$;

create or replace function public.complete_crypto_deposit(p_transfer uuid, p_admin uuid, p_amount numeric)
returns void language plpgsql security definer set search_path to 'public' as $$
declare t public.crypto_transfers%rowtype; v_wallet uuid;
begin
  select * into t from crypto_transfers where id = p_transfer for update;
  if not found or t.direction <> 'deposit' then raise exception 'Deposit not found'; end if;
  if t.status <> 'pending' then raise exception 'Deposit already %', t.status; end if;
  if p_amount <= 0 then raise exception 'Invalid amount'; end if;

  insert into wallets (user_id, currency) values (t.user_id, t.asset) on conflict (user_id, currency) do nothing;
  select id into v_wallet from wallets where user_id = t.user_id and currency = t.asset;
  perform post_ledger_entry(v_wallet, 'credit', p_amount, 'crypto_deposit', t.id, 'Deposit ' || t.asset);

  update crypto_transfers set status = 'completed', amount = p_amount, reviewed_by = p_admin, reviewed_at = now() where id = t.id;
  update transactions set status = 'success', amount = p_amount, completed_at = now() where id = t.transaction_id;
end;
$$;

create or replace function public.complete_crypto_withdrawal(p_transfer uuid, p_admin uuid, p_tx_hash text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare t public.crypto_transfers%rowtype;
begin
  select * into t from crypto_transfers where id = p_transfer for update;
  if not found or t.direction <> 'withdrawal' then raise exception 'Withdrawal not found'; end if;
  if t.status <> 'pending' then raise exception 'Withdrawal already %', t.status; end if;
  update crypto_transfers set status = 'completed', tx_hash = p_tx_hash, reviewed_by = p_admin, reviewed_at = now() where id = t.id;
  update transactions set status = 'success', completed_at = now() where id = t.transaction_id;
end;
$$;

-- Reject a deposit (nothing to undo) or a withdrawal (the debit is returned in full).
create or replace function public.reject_crypto_transfer(p_transfer uuid, p_admin uuid, p_note text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare t public.crypto_transfers%rowtype; v_wallet uuid;
begin
  select * into t from crypto_transfers where id = p_transfer for update;
  if not found then raise exception 'Transfer not found'; end if;
  if t.status <> 'pending' then raise exception 'Transfer already %', t.status; end if;
  if t.direction = 'withdrawal' then
    select id into v_wallet from wallets where user_id = t.user_id and currency = t.asset;
    perform post_ledger_entry(v_wallet, 'credit', t.amount + t.fee, 'crypto_withdrawal_refund', t.id, 'Withdrawal refused');
  end if;
  update crypto_transfers set status = 'rejected', admin_note = p_note, reviewed_by = p_admin, reviewed_at = now() where id = t.id;
  update transactions set status = 'failed', failure_reason = p_note, completed_at = now() where id = t.transaction_id;
end;
$$;

-- E. Admin lookups and reports -------------------------------------------------------------------
create or replace function public.admin_find_user_by_email(p_email text)
returns uuid language sql security definer set search_path to 'public' as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;

create or replace function public.admin_user_emails(p_ids uuid[])
returns table (id uuid, email text) language sql security definer set search_path to 'public' as $$
  select u.id, u.email::text from auth.users u where u.id = any(p_ids);
$$;

create or replace function public.admin_dashboard_stats()
returns jsonb language sql security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'users',            (select count(*) from profiles),
    'active_30d',       (select count(distinct user_id) from transactions where created_at > now() - interval '30 days'),
    'balances',         coalesce((select jsonb_object_agg(currency, total) from (select currency, sum(balance) as total from wallets group by currency) b), '{}'::jsonb),
    'deposits_total',   coalesce((select sum(amount) from deposits where status = 'success'), 0),
    'deposits_count',   (select count(*) from deposits where status = 'success'),
    'txn_total',        (select count(*) from transactions where service_category is not null and service_category <> 'wallet'),
    'txn_success',      (select count(*) from transactions where service_category is not null and service_category <> 'wallet' and status = 'success'),
    'txn_failed',       (select count(*) from transactions where service_category is not null and service_category <> 'wallet' and status = 'failed'),
    'txn_pending',      (select count(*) from transactions where service_category is not null and service_category <> 'wallet' and status in ('pending','processing')),
    -- Margin on completed service orders (what customers paid minus what providers charged) plus crypto fees.
    'revenue_30d',      coalesce((select sum(amount - coalesce(cost, amount)) from vtu_orders where status = 'success' and created_at > now() - interval '30 days'), 0)
                      + coalesce((select sum(fee) from crypto_orders where status = 'completed' and created_at > now() - interval '30 days'), 0),
    'revenue_total',    coalesce((select sum(amount - coalesce(cost, amount)) from vtu_orders where status = 'success'), 0)
                      + coalesce((select sum(fee) from crypto_orders where status = 'completed'), 0)
  );
$$;

create or replace function public.admin_report_daily(p_from timestamptz, p_to timestamptz)
returns table (day date, category text, status text, txn_count bigint, total_amount numeric)
language sql security definer set search_path to 'public' as $$
  select (created_at at time zone 'Africa/Lagos')::date, coalesce(service_category, type), status, count(*), coalesce(sum(amount), 0)
  from transactions where created_at >= p_from and created_at < p_to and currency = 'NGN'
  group by 1, 2, 3 order by 1 desc, 2, 3;
$$;

create or replace function public.admin_report_services(p_from timestamptz, p_to timestamptz)
returns table (service text, provider text, orders bigint, succeeded bigint, failed bigint, held bigint, total numeric, margin numeric)
language sql security definer set search_path to 'public' as $$
  select service_type, coalesce(provider, '-'), count(*),
         count(*) filter (where status = 'success'), count(*) filter (where status = 'failed'),
         count(*) filter (where status = 'needs_review'),
         coalesce(sum(amount) filter (where status = 'success'), 0),
         coalesce(sum(amount - coalesce(cost, amount)) filter (where status = 'success'), 0)
  from vtu_orders where created_at >= p_from and created_at < p_to
  group by 1, 2 order by 1, 2;
$$;

create or replace function public.admin_report_deposits(p_from timestamptz, p_to timestamptz)
returns table (day date, status text, deposits bigint, total numeric, gateway_fees numeric)
language sql security definer set search_path to 'public' as $$
  select (created_at at time zone 'Africa/Lagos')::date, status, count(*), coalesce(sum(amount), 0), coalesce(sum(gateway_fee), 0)
  from deposits where created_at >= p_from and created_at < p_to
  group by 1, 2 order by 1 desc, 2;
$$;

-- F. Lock every function down to the server ---------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'execute_crypto_swap(uuid,uuid)',
    'request_crypto_withdrawal(uuid,text,uuid,numeric,numeric,text,text)',
    'create_crypto_deposit(uuid,text,uuid,numeric,text,text)',
    'complete_crypto_deposit(uuid,uuid,numeric)',
    'complete_crypto_withdrawal(uuid,uuid,text)',
    'reject_crypto_transfer(uuid,uuid,text)',
    'admin_find_user_by_email(text)',
    'admin_user_emails(uuid[])',
    'admin_dashboard_stats()',
    'admin_report_daily(timestamptz,timestamptz)',
    'admin_report_services(timestamptz,timestamptz)',
    'admin_report_deposits(timestamptz,timestamptz)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
