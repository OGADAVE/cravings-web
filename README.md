# Cravings web

Next.js (App Router, TypeScript) + Supabase + Paystack. Shares the `cravingsApp` Supabase project with the mobile app.

## Setup
1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the keys.
   `SUPABASE_SERVICE_ROLE_KEY` and `PAYSTACK_SECRET_KEY` are server-only. Never prefix them with `NEXT_PUBLIC_`.
3. Database: run `…000002_security_hardening.sql`, `…000003_platform_tables.sql`, `…000004_multi_provider_routing.sql`, then `…000005_bills_and_sms.sql`, then `…000006_crypto_and_admin.sql`, then `…000007_withdrawals_kyc_referrals.sql`, then `…000008_sms_second_provider.sql`, then `…000009_security_and_alerts.sql`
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

## Crypto and admin tools
- **Trading**: buy and sell are instant swaps inside the customer's wallet at a price locked on the server for 60 seconds (`execute_crypto_swap` moves both wallets, the order and the transaction in one database transaction).
- **Pricing**: add an asset named `USDT` with manual NGN buy and sell rates first. Other coins are priced from Bybit's public spot price (or a manual USD price) times your USDT rate and margin. Sell must stay below buy; an asset that cannot produce a sane price cannot be switched on, and quotes are refused if the price feed is stale.
- **Deposits and withdrawals** of real crypto are processed by an admin (Admin → Crypto → Deposits and withdrawals). Withdrawals debit the customer immediately; declining one returns it in full. A transaction hash can only back one deposit. There is no automatic on-chain detection or sending yet.
- **Admin**: Users (search, suspend, audited wallet adjustments, identity review), Transactions (filters, provider attempts, re-check, re-verify Paystack), Reports (+CSV), Team (roles), Activity log, Crypto, Routing, Pricing, Held orders.
- The crypto service itself is switched on under Admin → Routing... or from the Overview list.

## Bank withdrawals, identity verification, referral bonuses
- **Withdrawals** (Paystack Transfers) go only to a bank account in the customer's own name (name is looked up from the bank and matched to the profile). The wallet is debited in the same database transaction as the withdrawal record and the daily-limit check. A transfer is never sent twice: unclear answers (timeout, pending, OTP) are verified by reference. The customer is refunded only when Paystack reports failed, reversed or abandoned. If a transfer is reported paid after a refund, nothing moves and it is held under Admin → Withdrawals.
  - Needs: a Paystack business account allowed to send transfers, a funded Paystack balance, **transfer OTP switched off**, and the webhook already configured for `charge.success` also receives `transfer.success`, `transfer.failed` and `transfer.reversed`. If Paystack IP whitelisting is on, Vercel requests are refused unless you have a static IP.
  - Settings: Admin → Withdrawals (limits per verification tier, fee, minimum tier, name matching). Switched off until you enable it.
- **Identity verification**: Tier 1 = government ID + selfie, Tier 2 = proof of address. Files go to the private `kyc-documents` bucket through the server (type is checked from the file's contents; photos are shrunk in the browser to fit Vercel's 4.5 MB request limit). Admins open documents through 2-minute signed links, and every viewing is logged. Approve or reject under Admin → Users → the customer.
- **Referral bonuses**: set the rules under Admin → Referrals (off by default). The inviter earns a bonus when the invited customer makes a qualifying deposit within the window. Earnings sit in a separate "Referral earnings" balance the customer moves into their wallet. Paid at most once per invited customer; caps, suspended-inviter and tier checks apply; admins can pay or reject manually.
- Reconciler: the same one-minute job also checks open withdrawals.

## Admin → Setup
A live readiness page: migrations, keys, webhooks, the background checker, every provider, every service, crypto, withdrawals and referrals, each marked Ready / Check / To do with a link to fix it. It also lists the addresses to paste into Paystack, VTU.ng, Inlomax and Supabase, and the SQL for the one-minute checker schedule.

## Swapping and adding providers
**Changing providers you already have needs no code.** In Admin → Routing you can switch a provider on or off, reorder primary / secondary / tertiary, choose "cheapest first", attach or remove a provider from a service, and change prices, fees and limits. Credentials are environment variables (Vercel), so changing keys needs a redeploy but no code change.

**Adding a provider that is not built in yet needs one small file.** Each provider's API is different, and what counts as "delivered", "failed" or "unclear" has to be decided carefully because money moves, so that translation is written once as an adapter:
1. Create `src/lib/purchases/adapters/<name>.ts` implementing `PurchaseAdapter` (copy `ebulksms.ts`, the smallest one, for SMS; `vtung.ts` for bills). It declares its `label`, which services it `supports`, and `isConfigured()`.
2. Import it and add it to the list in `src/lib/purchases/adapters/index.ts`.
3. Add its keys as environment variables and redeploy.
That is all. It then appears in Admin → Routing, can be attached to any service it supports, shows on the Setup page, and gets the same safety rules (debit first, record before sending, never resend, refund only on a confirmed failure).

## Bulk SMS with two providers
Termii is primary and EbulkSMS the fallback (change the order in Routing). A sender name must be registered with each provider, so approvals are recorded per provider and routing only uses providers where the customer's sender name is registered. EbulkSMS has no way to report approvals, so register the name in the EbulkSMS dashboard, then approve it in Admin → Routing and tick EbulkSMS. Enter each provider's cost per SMS part under Admin → Pricing.

## Password reset, PIN, notifications, legal pages, alerts
- **Password reset** (`/forgot-password`, `/reset-password`): in Supabase → Authentication → Email Templates, set the links so they work on any device, not only the browser that asked:
  - Reset password: `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`
  - Confirm sign-up: `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=signup&next=/dashboard`
  Also set Site URL under Authentication → URL Configuration, and add your own SMTP (Authentication → SMTP): the built-in sender allows only a few emails an hour.
- **Rate limiting**: login (8 tries per address and 40 per network per 10 minutes), sign-up, password-reset requests and PIN changes. Stored in the `rate_limits` table by one atomic function.
- **Transaction PIN** (4 digits, stored only as a salted scrypt hash): always required for bank withdrawals and crypto withdrawals; for crypto trades (switchable) and for purchases from a set amount up (Admin → Safety). Every attempt is counted before it is checked; 5 wrong tries lock it for 30 minutes. Customers set it under Security with their account password (which also covers a forgotten PIN); support can reset it from a customer's page.
- **Notifications**: inbox at `/dashboard/notifications`, unread count on the menu and the phone top bar.
- **Terms, Privacy, Support** pages are plain-language **starting templates**. Have a Nigerian lawyer review and adapt them. Set `NEXT_PUBLIC_COMPANY_NAME`, `NEXT_PUBLIC_COMPANY_ADDRESS`, `NEXT_PUBLIC_SUPPORT_EMAIL`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`.
- **Alerts**: set `ALERT_WEBHOOK_URL` (Slack or Discord incoming webhook). Low balances (Paystack, and providers whose API reports a balance: VTpass, Termii) and provider "out of funds / credentials rejected" errors are posted, once per problem every 6 hours. Balances refresh about every 10 minutes from the background checker. Set alert levels under Admin → Safety. Providers without a readable balance (VTU.ng, Inlomax, EbulkSMS) are covered by the funds-error alert only.
