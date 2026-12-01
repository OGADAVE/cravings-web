-- =====================================================================
-- CRAVINGS security and alerts  (RUN after 000008)
-- Rate limiting, transaction PINs, provider error tracking, safety settings.
-- All functions are server-only (service_role). Additive.
-- =====================================================================

-- A. Rate limiting --------------------------------------------------------------------
create table if not exists public.rate_limits (
  key          text primary key,
  count        integer not null,
  window_start timestamptz not null default now()
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- Returns true while the caller is within the limit. One atomic statement, so parallel requests cannot slip through.
create or replace function public.check_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare c integer;
begin
  insert into rate_limits (key, count, window_start) values (p_key, 1, now())
  on conflict (key) do update set
    count = case when rate_limits.window_start < now() - make_interval(secs => p_window_seconds) then 1 else rate_limits.count + 1 end,
    window_start = case when rate_limits.window_start < now() - make_interval(secs => p_window_seconds) then now() else rate_limits.window_start end
  returning count into c;
  return c <= p_limit;
end;
$$;

-- B. Transaction PIN ------------------------------------------------------------------------
create table if not exists public.user_pins (
  user_id         uuid primary key references public.profiles(id) on delete cascade,
  pin_hash        text not null,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.user_pins enable row level security;
revoke all on public.user_pins from anon, authenticated;

-- The attempt is COUNTED BEFORE the PIN is checked, so a burst of parallel guesses cannot exceed the limit.
create or replace function public.pin_begin_attempt(p_user uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.user_pins%rowtype; n integer;
begin
  select * into r from user_pins where user_id = p_user for update;
  if not found then return jsonb_build_object('state', 'not_set'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('state', 'locked', 'until', r.locked_until);
  end if;
  n := case when r.locked_until is not null then 1 else r.failed_attempts + 1 end;   -- an expired lock starts fresh
  update user_pins set failed_attempts = n, locked_until = null, updated_at = now() where user_id = p_user;
  return jsonb_build_object('state', 'ok', 'attempts', n);
end;
$$;

create or replace function public.pin_record_failure(p_user uuid, p_max integer, p_lock_minutes integer)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.user_pins%rowtype;
begin
  update user_pins set
    locked_until = case when failed_attempts >= p_max then now() + make_interval(mins => p_lock_minutes) else locked_until end,
    updated_at = now()
  where user_id = p_user returning * into r;
  return jsonb_build_object('attempts_left', greatest(p_max - r.failed_attempts, 0), 'locked', r.locked_until is not null and r.locked_until > now());
end;
$$;

create or replace function public.pin_clear_attempts(p_user uuid)
returns void language sql security definer set search_path to 'public' as $$
  update user_pins set failed_attempts = 0, locked_until = null, updated_at = now() where user_id = p_user;
$$;

-- C. Provider problems the admin should see -------------------------------------------------------
alter table public.providers add column if not exists last_error_at timestamptz;

-- D. Settings --------------------------------------------------------------------------------------
-- pin_purchase_threshold_ngn: purchases at or above this amount ask for the PIN (use a huge number to switch off).
-- Withdrawals and crypto withdrawals always ask for the PIN. pin_for_trades: crypto trades ask for it too.
insert into public.app_settings (key, value) values
  ('security', jsonb_build_object('pin_purchase_threshold_ngn', 20000, 'pin_for_trades', true)),
  ('alerts',   jsonb_build_object('thresholds', jsonb_build_object('paystack', 50000, 'vtpass', 10000, 'termii', 2000)))
on conflict (key) do nothing;

-- E. Lock the functions to the server -----------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'check_rate_limit(text,integer,integer)', 'pin_begin_attempt(uuid)', 'pin_record_failure(uuid,integer,integer)', 'pin_clear_attempts(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
