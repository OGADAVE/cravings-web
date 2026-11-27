-- =====================================================================
-- CRAVINGS bank withdrawals, identity uploads, referral bonuses  (RUN after 000006)
-- Money-moving steps are single SQL functions (all legs commit together or not at all).
-- Server-only: no browser can call these. Additive; the mobile app is unaffected.
-- =====================================================================

-- A. Settings that admins edit without a deploy -----------------------------------
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

insert into public.app_settings (key, value) values
  ('referral', jsonb_build_object(
      'enabled', false, 'bonus_ngn', 500, 'referee_bonus_ngn', 0, 'min_deposit_ngn', 1000, 'window_days', 30,
      'monthly_cap_per_referrer', 50, 'min_claim_ngn', 0, 'referrer_min_kyc_tier', 0)),
  ('withdrawal', jsonb_build_object(
      'require_name_match', true, 'daily_limits', jsonb_build_object('1', 500000, '2', 5000000)))
on conflict (key) do nothing;

-- B. Bank withdrawal becomes a service ------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.services'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%airtime%'
  loop execute format('alter table public.services drop constraint %I', c.conname); end loop;
end $$;
alter table public.services add constraint services_code_check
  check (code in ('airtime','data','bulk_sms','electricity','betting','crypto','withdrawal'));

-- margin_type/margin_value = the customer's withdrawal fee. Switched off until you enable it.
insert into public.services (code, name, sort_order, min_amount, max_amount, margin_type, margin_value, min_kyc_tier)
values ('withdrawal', 'Bank withdrawal', 7, 1000, 500000, 'flat', 50, 1)
on conflict (code) do nothing;

-- C. Saved bank accounts and withdrawals -------------------------------------------------
create table if not exists public.saved_bank_accounts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,
  bank_code      text not null,
  bank_name      text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  account_name   text not null,
  recipient_code text not null,
  last_used_at   timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  unique (user_id, bank_code, account_number)
);

-- status: submitting (row written, Paystack not yet answered) | processing (accepted, not final)
--         unknown (no usable answer) | success (conclusive) | failed (conclusive; customer REFUNDED)
--         needs_review (held for a human; money stays debited)
create table if not exists public.bank_withdrawals (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id),
  transaction_id     uuid references public.transactions(id),
  bank_code          text not null,
  bank_name          text not null,
  account_number     text not null,
  account_name       text not null,
  recipient_code     text not null,
  amount             numeric not null check (amount > 0),
  fee                numeric not null default 0 check (fee >= 0),
  reference          text not null unique,          -- sent to Paystack as the transfer reference
  provider_reference text,                          -- Paystack transfer code
  status             text not null default 'submitting'
                       check (status in ('submitting','processing','unknown','success','failed','needs_review')),
  failure_reason     text,
  check_count        integer not null default 0,
  next_check_at      timestamptz,
  lock_until         timestamptz,
  idempotency_key    text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  resolved_at        timestamptz
);
create unique index if not exists bank_withdrawals_idem_key on public.bank_withdrawals (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists bank_withdrawals_user_idx on public.bank_withdrawals (user_id, created_at desc);
create index if not exists bank_withdrawals_open_idx on public.bank_withdrawals (next_check_at) where status in ('submitting','processing','unknown','needs_review');

alter table public.saved_bank_accounts enable row level security;
alter table public.bank_withdrawals    enable row level security;
revoke all on public.saved_bank_accounts, public.bank_withdrawals from anon, authenticated;
grant select on public.saved_bank_accounts, public.bank_withdrawals to authenticated;
drop policy if exists own_saved_banks on public.saved_bank_accounts;
create policy own_saved_banks on public.saved_bank_accounts for select to authenticated using (auth.uid() = user_id);
drop policy if exists own_bank_withdrawals on public.bank_withdrawals;
create policy own_bank_withdrawals on public.bank_withdrawals for select to authenticated using (auth.uid() = user_id);
drop trigger if exists bank_withdrawals_set_updated_at on public.bank_withdrawals;
create trigger bank_withdrawals_set_updated_at before update on public.bank_withdrawals for each row execute function public.set_updated_at();

-- Debit the wallet and record the withdrawal in ONE transaction. The wallet row is locked first, so two
-- simultaneous requests from one customer cannot both slip under the daily limit.
create or replace function public.create_bank_withdrawal(
  p_user uuid, p_idem text, p_bank_code text, p_bank_name text, p_account_number text, p_account_name text,
  p_recipient text, p_amount numeric, p_fee numeric, p_reference text, p_daily_limit numeric)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid := gen_random_uuid(); v_wallet uuid; v_tx uuid; v_today numeric;
begin
  if p_amount <= 0 or p_fee < 0 then raise exception 'Invalid amount'; end if;
  insert into wallets (user_id, currency) values (p_user, 'NGN') on conflict (user_id, currency) do nothing;
  select id into v_wallet from wallets where user_id = p_user and currency = 'NGN' for update;

  if p_daily_limit is not null then
    select coalesce(sum(amount), 0) into v_today from bank_withdrawals
    where user_id = p_user and status <> 'failed'
      and (created_at at time zone 'Africa/Lagos')::date = (now() at time zone 'Africa/Lagos')::date;
    if v_today + p_amount > p_daily_limit then
      raise exception 'Daily limit exceeded: %', greatest(p_daily_limit - v_today, 0);
    end if;
  end if;

  insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, fee, idempotency_key, metadata)
  values (p_user, 'bank_withdrawal', 'pending', p_amount, 'NGN', p_reference, 'withdrawal', 'paystack', p_fee, p_idem,
          jsonb_build_object('bank', p_bank_name, 'account_number', p_account_number, 'account_name', p_account_name))
  returning id into v_tx;

  insert into bank_withdrawals (id, user_id, transaction_id, bank_code, bank_name, account_number, account_name, recipient_code, amount, fee, reference, idempotency_key)
  values (v_id, p_user, v_tx, p_bank_code, p_bank_name, p_account_number, p_account_name, p_recipient, p_amount, p_fee, p_reference, p_idem);

  perform post_ledger_entry(v_wallet, 'debit', p_amount + p_fee, 'bank_withdrawal', v_id, 'Withdrawal to ' || p_bank_name);
  return v_id;
end;
$$;

-- Return the money. Idempotent. Refuses a withdrawal that was paid.
create or replace function public.refund_bank_withdrawal(p_withdrawal uuid, p_reason text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare w public.bank_withdrawals%rowtype; v_wallet uuid;
begin
  select * into w from bank_withdrawals where id = p_withdrawal for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if w.status = 'failed' then return 'already_refunded'; end if;
  if w.status = 'success' then raise exception 'Withdrawal was already paid'; end if;
  select id into v_wallet from wallets where user_id = w.user_id and currency = 'NGN';
  perform post_ledger_entry(v_wallet, 'credit', w.amount + w.fee, 'bank_withdrawal_refund', w.id, 'Withdrawal refunded');
  update bank_withdrawals set status = 'failed', failure_reason = p_reason, resolved_at = now(), lock_until = null where id = w.id;
  update transactions set status = 'failed', failure_reason = p_reason, completed_at = now() where id = w.transaction_id;
  return 'refunded';
end;
$$;

-- Mark paid. If it was already refunded, do NOT touch money: hold it for a human instead.
create or replace function public.complete_bank_withdrawal(p_withdrawal uuid, p_provider_ref text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare w public.bank_withdrawals%rowtype;
begin
  select * into w from bank_withdrawals where id = p_withdrawal for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if w.status = 'success' then return 'already_paid'; end if;
  if w.status = 'failed' then
    update bank_withdrawals set status = 'needs_review', failure_reason = 'Paystack reports this was paid AFTER the customer was refunded. Recover the funds.', provider_reference = coalesce(p_provider_ref, provider_reference) where id = w.id;
    return 'conflict';
  end if;
  update bank_withdrawals set status = 'success', provider_reference = coalesce(p_provider_ref, provider_reference), failure_reason = null, resolved_at = now(), lock_until = null where id = w.id;
  update transactions set status = 'success', completed_at = now(), failure_reason = null where id = w.transaction_id;
  return 'paid';
end;
$$;

-- D. Identity documents ------------------------------------------------------------------------
alter table public.kyc_submissions add column if not exists review_note text;

create table if not exists public.kyc_files (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  kind          text not null check (kind in ('id_document','selfie','proof_of_address')),
  path          text not null unique,
  mime          text not null,
  size_bytes    integer not null,
  original_name text,
  submission_id uuid references public.kyc_submissions(id),
  created_at    timestamptz not null default now()
);
create index if not exists kyc_files_user_idx on public.kyc_files (user_id, created_at desc);
alter table public.kyc_files enable row level security;
revoke all on public.kyc_files from anon, authenticated;

-- Private bucket. No storage policies exist for it, so only the server (service role) can read or write.
-- If this insert fails on your project, create a PRIVATE bucket named kyc-documents in the dashboard instead.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc-documents', 'kyc-documents', false, 5242880, array['image/jpeg','image/png','application/pdf'])
on conflict (id) do nothing;

-- E. Referral bonuses ------------------------------------------------------------------------------
alter table public.referrals
  add column if not exists paid_at timestamptz,
  add column if not exists note    text;

create or replace function public.app_setting(p_key text)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((select value from app_settings where key = p_key), '{}'::jsonb);
$$;

-- Pay the bonus when a referred customer makes a qualifying deposit. Safe to call repeatedly.
-- Returns why nothing was paid, or 'paid'. Rules come from app_settings 'referral'.
create or replace function public.pay_referral_bonus(p_user uuid, p_deposit uuid)
returns text language plpgsql security definer set search_path to 'public' as $$
declare
  s jsonb := app_setting('referral');
  r public.referrals%rowtype; d public.deposits%rowtype; ref_profile public.profiles%rowtype; referee public.profiles%rowtype;
  v_bonus numeric; v_bonus2 numeric; v_paid_month integer; v_cap integer; v_w uuid; v_tx uuid;
begin
  if coalesce((s->>'enabled')::boolean, false) is not true then return 'disabled'; end if;

  select * into r from referrals where referred_id = p_user for update;
  if not found then return 'no_referral'; end if;
  if r.bonus_status <> 'pending' then return 'already_' || r.bonus_status; end if;

  select * into d from deposits where id = p_deposit and user_id = p_user and status = 'success';
  if not found then return 'no_deposit'; end if;
  if d.amount < coalesce((s->>'min_deposit_ngn')::numeric, 0) then return 'below_minimum'; end if;

  select * into referee from profiles where id = p_user;
  if now() - referee.created_at > make_interval(days => coalesce((s->>'window_days')::integer, 30)) then
    update referrals set bonus_status = 'expired' where id = r.id;
    return 'expired';
  end if;

  select * into ref_profile from profiles where id = r.referrer_id;
  if ref_profile.is_suspended or ref_profile.kyc_tier < coalesce((s->>'referrer_min_kyc_tier')::integer, 0) then return 'referrer_not_eligible'; end if;

  v_cap := coalesce((s->>'monthly_cap_per_referrer')::integer, 0);
  if v_cap > 0 then
    select count(*) into v_paid_month from referrals
    where referrer_id = r.referrer_id and bonus_status = 'paid'
      and date_trunc('month', paid_at at time zone 'Africa/Lagos') = date_trunc('month', now() at time zone 'Africa/Lagos');
    if v_paid_month >= v_cap then return 'cap_reached'; end if;
  end if;

  v_bonus  := coalesce((s->>'bonus_ngn')::numeric, 0);
  v_bonus2 := coalesce((s->>'referee_bonus_ngn')::numeric, 0);
  if v_bonus <= 0 and v_bonus2 <= 0 then return 'no_bonus'; end if;

  if v_bonus > 0 then
    insert into wallets (user_id, currency) values (r.referrer_id, 'REFERRAL') on conflict (user_id, currency) do nothing;
    select id into v_w from wallets where user_id = r.referrer_id and currency = 'REFERRAL';
    perform post_ledger_entry(v_w, 'credit', v_bonus, 'referral_bonus', r.id, 'Referral bonus');
    insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, idempotency_key, completed_at)
    values (r.referrer_id, 'referral_bonus', 'success', v_bonus, 'NGN', 'CRV-REF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), 'referral', 'internal', r.id::text, now())
    returning id into v_tx;
    insert into notifications (user_id, type, title, body)
    values (r.referrer_id, 'referral', 'Referral bonus earned', 'A friend you invited made their first qualifying deposit. Your bonus is in your referral earnings.');
  end if;

  if v_bonus2 > 0 then
    insert into wallets (user_id, currency) values (p_user, 'REFERRAL') on conflict (user_id, currency) do nothing;
    select id into v_w from wallets where user_id = p_user and currency = 'REFERRAL';
    perform post_ledger_entry(v_w, 'credit', v_bonus2, 'referral_bonus', r.id, 'Welcome bonus');
    insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, idempotency_key, completed_at)
    values (p_user, 'referral_bonus', 'success', v_bonus2, 'NGN', 'CRV-REF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), 'referral', 'internal', r.id::text || '-referee', now());
  end if;

  update referrals set bonus_amount = v_bonus, bonus_status = 'paid', paid_at = now(), source_transaction_id = d.transaction_id where id = r.id;
  return 'paid';
end;
$$;

-- Admin override: pay a pending referral now, any amount, ignoring the rules (the admin takes responsibility).
create or replace function public.admin_pay_referral(p_referral uuid, p_amount numeric, p_note text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare r public.referrals%rowtype; v_w uuid;
begin
  if p_amount <= 0 then raise exception 'Invalid amount'; end if;
  select * into r from referrals where id = p_referral for update;
  if not found then raise exception 'Referral not found'; end if;
  if r.bonus_status = 'paid' then return 'already_paid'; end if;
  insert into wallets (user_id, currency) values (r.referrer_id, 'REFERRAL') on conflict (user_id, currency) do nothing;
  select id into v_w from wallets where user_id = r.referrer_id and currency = 'REFERRAL';
  perform post_ledger_entry(v_w, 'credit', p_amount, 'referral_bonus', r.id, 'Referral bonus (manual)');
  insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, idempotency_key, completed_at)
  values (r.referrer_id, 'referral_bonus', 'success', p_amount, 'NGN', 'CRV-REF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), 'referral', 'admin', r.id::text, now());
  insert into notifications (user_id, type, title, body) values (r.referrer_id, 'referral', 'Referral bonus earned', 'A referral bonus was added to your referral earnings.');
  update referrals set bonus_amount = p_amount, bonus_status = 'paid', paid_at = now(), note = p_note where id = r.id;
  return 'paid';
end;
$$;

-- Move referral earnings into the main naira wallet (both legs in one transaction).
create or replace function public.claim_referral_earnings(p_user uuid, p_amount numeric)
returns numeric language plpgsql security definer set search_path to 'public' as $$
declare v_ref uuid; v_ngn uuid; v_bal numeric; v_amt numeric; v_min numeric := coalesce((app_setting('referral')->>'min_claim_ngn')::numeric, 0); v_id uuid := gen_random_uuid();
begin
  select id, balance into v_ref, v_bal from wallets where user_id = p_user and currency = 'REFERRAL' for update;
  if not found then raise exception 'No referral earnings yet'; end if;
  v_amt := coalesce(p_amount, v_bal);
  if v_amt <= 0 or v_amt > v_bal then raise exception 'Insufficient referral earnings'; end if;
  if v_amt < v_min then raise exception 'Minimum to move is %', v_min; end if;
  insert into wallets (user_id, currency) values (p_user, 'NGN') on conflict (user_id, currency) do nothing;
  select id into v_ngn from wallets where user_id = p_user and currency = 'NGN';
  perform post_ledger_entry(v_ref, 'debit',  v_amt, 'referral_claim', v_id, 'Moved to wallet');
  perform post_ledger_entry(v_ngn, 'credit', v_amt, 'referral_claim', v_id, 'From referral earnings');
  insert into transactions (user_id, type, status, amount, currency, reference, service_category, provider, idempotency_key, completed_at)
  values (p_user, 'referral_claim', 'success', v_amt, 'NGN', 'CRV-REF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)), 'referral', 'internal', v_id::text, now());
  return v_amt;
end;
$$;

-- F. Lock every function to the server -------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'create_bank_withdrawal(uuid,text,text,text,text,text,text,numeric,numeric,text,numeric)',
    'refund_bank_withdrawal(uuid,text)', 'complete_bank_withdrawal(uuid,text)',
    'app_setting(text)', 'pay_referral_bonus(uuid,uuid)', 'admin_pay_referral(uuid,numeric,text)', 'claim_referral_earnings(uuid,numeric)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
