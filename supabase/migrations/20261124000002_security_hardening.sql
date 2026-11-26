-- =====================================================================
-- CRAVINGS security hardening  (RUN ON PRODUCTION, in one go)
-- Safe to re-run. Does not touch any data except adding indexes.
-- Already applied manually on 2026-11-24 (parts 3 and 4 below):
--   revoke execute on ledger functions; limit profile updates.
-- Those statements are repeated here so the repo matches production.
-- Behaviour change for the mobile app: none, unless it writes directly
-- to wallets/ledger/transactions tables or calls the ledger functions
-- from the client. RLS already blocked those writes; these revokes add a
-- second layer. Test login, dashboard, wallet view and notification
-- read-marking in the mobile app right after running.
-- =====================================================================

-- 1. Stop new objects from being auto-exposed to browser roles ----------
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

-- 2. Strip excess table privileges; re-grant only what clients need ------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.profiles, public.wallets, public.transactions,
                public.ledger_entries, public.crypto_orders, public.vtu_orders,
                public.kyc_submissions, public.referrals, public.notifications
  to authenticated;

-- columns a signed-in user may change themselves
grant update (full_name, phone) on public.profiles      to authenticated;
grant update (read)             on public.notifications to authenticated;

-- 3. Ledger functions: server (service_role) only ------------------------
revoke execute on function public.post_ledger_entry(uuid,text,numeric,text,uuid,text) from public, anon, authenticated;
revoke execute on function public.transfer_between_wallets(uuid,uuid,numeric,text,uuid) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 4. RLS policies: authenticated only, and WITH CHECK on updates ---------
drop policy if exists own_profile on public.profiles;
drop policy if exists own_profile_update on public.profiles;
create policy own_profile on public.profiles for select to authenticated
  using (auth.uid() = id);
create policy own_profile_update on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists own_wallets on public.wallets;
create policy own_wallets on public.wallets for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_ledger on public.ledger_entries;
create policy own_ledger on public.ledger_entries for select to authenticated
  using (wallet_id in (select w.id from public.wallets w where w.user_id = auth.uid()));

drop policy if exists own_transactions on public.transactions;
create policy own_transactions on public.transactions for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_crypto_orders on public.crypto_orders;
create policy own_crypto_orders on public.crypto_orders for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_vtu_orders on public.vtu_orders;
create policy own_vtu_orders on public.vtu_orders for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_kyc on public.kyc_submissions;
create policy own_kyc on public.kyc_submissions for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists own_referrals on public.referrals;
create policy own_referrals on public.referrals for select to authenticated
  using (auth.uid() = referrer_id or auth.uid() = referred_id);

drop policy if exists own_notifications on public.notifications;
drop policy if exists own_notifications_update on public.notifications;
create policy own_notifications on public.notifications for select to authenticated
  using (auth.uid() = user_id);
create policy own_notifications_update on public.notifications for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 5. Defense in depth: protect sensitive profile columns -----------------
create or replace function public.protect_profile_columns()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.role() in ('anon', 'authenticated') then
    if new.is_admin      is distinct from old.is_admin
    or new.is_suspended  is distinct from old.is_suspended
    or new.kyc_tier      is distinct from old.kyc_tier
    or new.kyc_status    is distinct from old.kyc_status
    or new.referral_code is distinct from old.referral_code
    or new.referred_by   is distinct from old.referred_by
    or new.id            is distinct from old.id then
      raise exception 'Protected profile fields can only be changed by the server';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_columns on public.profiles;
create trigger profiles_protect_columns
  before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- 6. Ledger and admin log are append-only --------------------------------
create or replace function public.forbid_mutation()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception '% on % is not allowed (append-only table)', tg_op, tg_table_name;
end;
$$;

drop trigger if exists ledger_entries_append_only on public.ledger_entries;
create trigger ledger_entries_append_only
  before update or delete on public.ledger_entries
  for each row execute function public.forbid_mutation();

drop trigger if exists admin_logs_append_only on public.admin_logs;
create trigger admin_logs_append_only
  before update or delete on public.admin_logs
  for each row execute function public.forbid_mutation();

-- 7. updated_at maintenance ----------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['profiles','wallets','transactions','crypto_orders','vtu_orders'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;

-- 8. Ledger: idempotent, respects locked_balance ---------------------------
-- A given (wallet, reference_type, reference_id, direction) can post once.
-- Replaying the same call (e.g. a repeated Paystack webhook) returns the
-- original balance instead of crediting twice.
-- If this index fails to create, duplicates already exist: tell me.
create unique index if not exists ledger_entries_idempotency_idx
  on public.ledger_entries (wallet_id, reference_type, reference_id, direction)
  where reference_id is not null;

create index if not exists ledger_entries_wallet_created_idx
  on public.ledger_entries (wallet_id, created_at desc);

create or replace function public.post_ledger_entry(
  p_wallet_id uuid, p_direction text, p_amount numeric,
  p_reference_type text, p_reference_id uuid, p_memo text default null)
returns numeric language plpgsql security definer set search_path to 'public' as $$
declare
  v_balance numeric;
  v_locked  numeric;
  v_new_balance numeric;
  v_existing numeric;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Ledger amount must be positive, got %', p_amount;
  end if;
  if p_direction not in ('debit', 'credit') then
    raise exception 'Invalid direction: %', p_direction;
  end if;

  select balance, locked_balance into v_balance, v_locked
  from wallets where id = p_wallet_id for update;      -- serialises concurrent calls
  if not found then
    raise exception 'Wallet % not found', p_wallet_id;
  end if;

  if p_reference_id is not null then
    select balance_after into v_existing from ledger_entries
    where wallet_id = p_wallet_id and reference_type = p_reference_type
      and reference_id = p_reference_id and direction = p_direction;
    if found then
      return v_existing;                                 -- idempotent replay
    end if;
  end if;

  if p_direction = 'debit' then
    if v_balance - v_locked < p_amount then
      raise exception 'Insufficient available balance in wallet %: available %, need %',
        p_wallet_id, v_balance - v_locked, p_amount;
    end if;
    v_new_balance := v_balance - p_amount;
  else
    v_new_balance := v_balance + p_amount;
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
declare
  v_from text; v_to text;
begin
  if p_from_wallet_id = p_to_wallet_id then
    raise exception 'Cannot transfer to the same wallet';
  end if;
  select currency into v_from from wallets where id = p_from_wallet_id;
  select currency into v_to   from wallets where id = p_to_wallet_id;
  if v_from is null or v_to is null then
    raise exception 'Wallet not found';
  end if;
  if v_from <> v_to then
    raise exception 'Currency mismatch: % vs %', v_from, v_to;
  end if;
  perform post_ledger_entry(p_from_wallet_id, 'debit',  p_amount, p_reference_type, p_reference_id, 'transfer out');
  perform post_ledger_entry(p_to_wallet_id,   'credit', p_amount, p_reference_type, p_reference_id, 'transfer in');
end;
$$;

-- create-or-replace keeps privileges, but re-assert them explicitly
revoke execute on function public.post_ledger_entry(uuid,text,numeric,text,uuid,text) from public, anon, authenticated;
revoke execute on function public.transfer_between_wallets(uuid,uuid,numeric,text,uuid) from public, anon, authenticated;
grant  execute on function public.post_ledger_entry(uuid,text,numeric,text,uuid,text) to service_role;
grant  execute on function public.transfer_between_wallets(uuid,uuid,numeric,text,uuid) to service_role;

-- 9. Server helper: create a wallet on demand (e.g. REFERRAL) -------------
create or replace function public.ensure_wallet(p_user_id uuid, p_currency text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid;
begin
  insert into wallets (user_id, currency) values (p_user_id, upper(p_currency))
  on conflict (user_id, currency) do nothing;
  select id into v_id from wallets where user_id = p_user_id and currency = upper(p_currency);
  return v_id;
end;
$$;
revoke execute on function public.ensure_wallet(uuid,text) from public, anon, authenticated;
grant  execute on function public.ensure_wallet(uuid,text) to service_role;

-- 10. Remove dead code -------------------------------------------------------
-- handle_new_cravings_user() is not attached to any trigger and would fail
-- (it inserts a wallet without a currency).
drop function if exists public.handle_new_cravings_user();

-- 11. OPTIONAL, run later after checking existing values -----------------------
-- select type, status, count(*) from public.transactions group by 1,2;
-- select distinct currency from public.wallets;
-- Then, if the mobile app only uses these values:
-- alter table public.transactions add constraint transactions_status_check
--   check (status in ('pending','processing','success','failed','reversed')) not valid;
-- alter table public.wallets add constraint wallets_currency_check
--   check (currency in ('NGN','USDT','BTC','ETH','REFERRAL')) not valid;
