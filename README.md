# Cravings web

Next.js (App Router, TypeScript) + Supabase + Paystack. Shares the `cravingsApp` Supabase project with the mobile app.

## Setup
1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the keys.
   `SUPABASE_SERVICE_ROLE_KEY` and `PAYSTACK_SECRET_KEY` are server-only. Never prefix them with `NEXT_PUBLIC_`.
3. Database: run `…000002_security_hardening.sql`, `…000003_platform_tables.sql`, `…000004_multi_provider_routing.sql`, then `…000005_bills_and_sms.sql`
   in the Supabase SQL Editor, in that order. `…000001_baseline` is documentation only; do not run it on production.
4. Paystack dashboard → Settings → API: set the webhook URL to `https://<your-domain>/api/webhooks/paystack`.
5. `npm run dev`

## Make yourself an admin
In the SQL Editor, replacing the email:
```sql
update public.profiles set is_admin = true where id = (select id from auth.users where email = 'you@example.com');
insert into public.admin_roles (user_id, role)
  select id, 'super_admin' from auth.users where email = 'you@example.com'
  on conflict (user_id) do update set role = 'super_admin';
```

## Layout
- `src/lib/ledger.ts`: the only code that changes balances (idempotent, via `post_ledger_entry`).
- `src/lib/deposits.ts`: verifies Paystack payments server-side and credits the wallet once.
- `src/lib/purchases/`: airtime and data with multi-provider routing (VTpass, Inlomax, VTU.ng). Read the rules at the top of `orchestrator.ts`.
- `src/lib/providers/types.ts`: interfaces for the services still to build (SMS, electricity, betting, crypto).
- `src/lib/admin.ts`: server-side role checks and audit logging. Every admin action must call both.
- Browser code uses the anon key and RLS only. Anything privileged goes through the service-role client in server code.

## Deploy (Vercel)
Import the GitHub repo, add the env vars above, set `NEXT_PUBLIC_SITE_URL` to the production URL, and add that URL
plus `/auth/callback` to Supabase → Authentication → URL Configuration.

## Airtime and data: going live checklist
1. Add provider keys to `.env.local` / Vercel (see `.env.example`), plus `CRON_SECRET`.
2. Admin → Routing → "Sync catalogue" for each provider (or `curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$SITE/api/ops/sync-catalog?provider=vtpass"`).
3. Admin → Routing: set Primary / Secondary / Tertiary for airtime and data. Admin → Pricing: enter airtime discounts for providers that do not report them (VTpass, VTU.ng).
4. Admin → Pricing → Data plans: new plans arrive switched off. Check each price, then switch on. A plan cannot go live if the cheapest provider costs more than your price.
5. Set the reconciler to run every minute (see below), then switch airtime and data on under Routing. It refuses to switch on a service with nothing to route to.
6. Admin → Held orders: purchases the system could not confirm automatically. Check the provider dashboard, then record delivered or not delivered.
6. Webhooks: VTU.ng -> `/api/webhooks/vtung` (X-VTU-Signature-256), Inlomax -> `/api/webhooks/inlomax`. Set the secrets in both dashboards.

## Reconciler schedule
Vercel Hobby cron runs once a day, which is too slow. Use Supabase instead (free): enable the `pg_cron` and `pg_net`
extensions, then:
```sql
select cron.schedule('cravings-reconcile', '* * * * *', $$
  select net.http_post(
    url := 'https://<your-domain>/api/cron/reconcile',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
  );
$$);
```

## Electricity, betting and bulk SMS
- All three use the same safety rules as airtime and data (debit first, record every attempt, never reroute or refund while an attempt is unconfirmed, held orders go to Admin → Held orders).
- **Electricity**: VTpass (primary) and VTU.ng. Inlomax is not listed because its electricity API was not verified. Customers verify the meter first; a signed token (`VALIDATION_SECRET`) ties the payment to the verified meter. Prepaid tokens appear on the status screen and the receipt. A prepaid purchase without its token is never marked complete.
- **Betting**: VTU.ng only (VTpass does not offer betting funding). Single provider, so no fallback. Account is verified first; customers confirm they are 18+.
- **Bulk SMS**: Termii, up to 100 numbers per campaign. Termii cannot confirm an SMS by our reference, so an unclear answer holds the campaign for review instead of resending.
- Setup: sync catalogues (Routing), enter provider discounts and the SMS provider cost (Pricing), set the customer SMS price and electricity/betting fee (Routing), approve sender names (Routing), then switch each service on.
- Betting funding is regulated in Nigeria. Confirm with a lawyer that your business may offer it before you switch it on.
