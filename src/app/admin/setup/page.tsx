import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter, listAdapters } from '@/lib/purchases/adapters';
import { smsDefaults } from '@/lib/sms/senders';
import { siteUrl } from '@/lib/env';
import { CopyButton } from '@/components/copy-button';
import { formatDate } from '@/lib/format';

export const metadata = { title: 'Setup' };

type State = 'ok' | 'warn' | 'todo';
type Item = { label: string; state: State; detail?: string; href?: string };
const TEXT: Record<State, string> = { ok: 'Ready', warn: 'Check', todo: 'To do' };
const PILL: Record<State, string> = { ok: 'pill-ok', warn: 'pill-pending', todo: 'pill-failed' };

const SERVICE_CODES = ['airtime', 'data', 'electricity', 'betting', 'bulk_sms'];
const SERVICE_NAMES: Record<string, string> = { airtime: 'Airtime', data: 'Data', electricity: 'Electricity', betting: 'Betting', bulk_sms: 'Bulk SMS' };

const set = (name: string) => Boolean(process.env[name]);

export default async function SetupPage() {
  await requireAdmin();
  const d = createAdminClient();
  const base = siteUrl();
  const adapters = listAdapters();
  const NAMES: Record<string, string> = Object.fromEntries(adapters.map((a) => [a.code, a.label]));
  const smsDef = await smsDefaults();

  // 1. Which migrations are in place? Each probe reads a table or column that migration created.
  const probes: [string, string, string][] = [
    ['deposits', 'id', '3'], ['provider_products', 'variant', '5'], ['crypto_quotes', 'id', '6'], ['bank_withdrawals', 'id', '7'], ['app_settings', 'key', '7'],
  ];
  const missing = (await Promise.all(probes.map(async ([t, c, m]) => ((await d.from(t).select(c).limit(1)).error ? m : null)))).filter(Boolean) as string[];

  const [{ data: services }, { data: slots }, { data: providers }, { data: products }, { data: events }, { data: heartbeat },
    { count: activePlans }, { data: usdt }, { data: cryptoOn }, { count: supers }, { data: wd }, { data: ref }, { data: bucket }] = await Promise.all([
    d.from('services').select('code, is_enabled, unit_price, margin_value, min_amount, max_amount').order('sort_order'),
    d.from('provider_services').select('provider_code, service_code, is_active'),
    d.from('providers').select('code, is_active, health_status'),
    d.from('provider_products').select('provider_code, service_code, is_available, last_synced_at, cost_price, discount_percent').limit(20000),
    d.from('webhook_events').select('provider, created_at').order('created_at', { ascending: false }).limit(300),
    d.from('app_settings').select('value').eq('key', 'reconciler').maybeSingle(),
    d.from('data_plans').select('id', { count: 'exact', head: true }).eq('is_active', true),
    d.from('crypto_assets').select('symbol, is_enabled, buy_rate_ngn, sell_rate_ngn').eq('symbol', 'USDT').maybeSingle(),
    d.from('crypto_assets').select('symbol').eq('is_enabled', true),
    d.from('admin_roles').select('user_id', { count: 'exact', head: true }).eq('role', 'super_admin'),
    d.from('app_settings').select('value').eq('key', 'withdrawal').maybeSingle(),
    d.from('app_settings').select('value').eq('key', 'referral').maybeSingle(),
    d.storage.getBucket('kyc-documents'),
  ]);

  const lastEvent = (p: string) => (events ?? []).find((e) => e.provider === p)?.created_at as string | undefined;
  const beat = (heartbeat?.value as { at?: string } | undefined)?.at;
  const beatAge = beat ? (Date.now() - new Date(beat).getTime()) / 60000 : null;

  // ---- Section: foundation
  const foundation: Item[] = [
    { label: 'Database migrations', state: missing.length ? 'todo' : 'ok', detail: missing.length ? `Missing: migration${missing.length > 1 ? 's' : ''} ${[...new Set(missing)].sort().join(', ')}. Run them in the Supabase SQL Editor, in order.` : 'Tables for deposits, providers, crypto, withdrawals and settings are present. (Migrations 1 and 2 cannot be checked from here: confirm you ran them.)' },
    { label: 'Supabase keys', state: set('NEXT_PUBLIC_SUPABASE_URL') && set('NEXT_PUBLIC_SUPABASE_ANON_KEY') && set('SUPABASE_SERVICE_ROLE_KEY') ? 'ok' : 'todo', detail: 'NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (server only).' },
    { label: 'Site address', state: set('NEXT_PUBLIC_SITE_URL') && !(process.env.NODE_ENV === 'production' && base.includes('localhost')) ? 'ok' : 'todo', detail: `NEXT_PUBLIC_SITE_URL is ${base}. On Vercel it must be your real address, and the same address (plus /auth/callback) must be added in Supabase under Authentication → URL Configuration.` },
    { label: 'Signing secrets', state: set('VALIDATION_SECRET') && set('CRON_SECRET') ? 'ok' : 'todo', detail: 'VALIDATION_SECRET (proves a meter, betting or bank account was verified) and CRON_SECRET (protects the scheduled jobs). Use long random strings.' },
    { label: 'Background checker (reconciler)', state: beatAge !== null && beatAge < 5 ? 'ok' : 'todo', detail: beat ? `Last ran ${formatDate(beat)}.${beatAge! >= 5 ? ' It should run every minute: set up the schedule below.' : ''}` : 'Has never run. It confirms pending purchases and withdrawals, so set up the schedule below before taking real payments.' },
    { label: 'Private document storage', state: bucket ? 'ok' : 'todo', detail: 'The private kyc-documents bucket holds identity documents.' },
    { label: 'Super admins', state: (supers ?? 0) >= 2 ? 'ok' : 'warn', detail: `${supers ?? 0} super admin${supers === 1 ? '' : 's'}. Two is safer: one person locked out should not lock everyone out.`, href: '/admin/team' },
  ];

  // ---- Section: payments (Paystack)
  const paystackEvents = lastEvent('paystack');
  const payments: Item[] = [
    { label: 'Paystack secret key', state: set('PAYSTACK_SECRET_KEY') ? 'ok' : 'todo', detail: 'PAYSTACK_SECRET_KEY. Use a test key first, then switch to the live key.' },
    { label: 'Paystack webhook', state: paystackEvents ? 'ok' : 'todo', detail: paystackEvents ? `Last event received ${formatDate(paystackEvents)}.` : `Not seen yet. In Paystack: Settings → API Keys & Webhooks, set the webhook URL to ${base}/api/webhooks/paystack, then make a test deposit.` },
  ];

  // ---- Section: providers
  const providerItems: Item[] = adapters.map((ad) => {
    const code = ad.code;
    const keys = ad.configured;
    const row = providers?.find((p) => p.code === code);
    const mine = (products ?? []).filter((p) => p.provider_code === code);
    const live = mine.filter((p) => p.is_available).length;
    const synced = mine.map((p) => p.last_synced_at).filter(Boolean).sort().pop() as string | undefined;
    const needsCatalogue = ad.supports.some((x) => x !== 'bulk_sms');
    const hasHook = code === 'vtung' || code === 'inlomax';
    const hook = hasHook ? lastEvent(code) : undefined;
    let state: State = 'ok'; let detail = '';
    if (!keys) { state = 'todo'; detail = 'API keys not set on the server. See .env.example for the names.'; }
    else if (needsCatalogue && live === 0) { state = 'todo'; detail = 'Keys are set. Now sync its catalogue.'; }
    else if (!row?.is_active) { state = 'warn'; detail = 'Keys are set but it is switched off.'; }
    else {
      detail = needsCatalogue ? `${live} products listed${synced ? `, synced ${formatDate(synced)}` : ''}.` : 'Keys set.';
      if (row.health_status === 'down' || row.health_status === 'degraded') { state = 'warn'; detail += ` Health: ${row.health_status}.`; }
      if (hasHook && !hook) { detail += ` Optional but recommended: add its webhook (${base}/api/webhooks/${code}) and set ${code === 'vtung' ? 'VTUNG' : 'INLOMAX'}_WEBHOOK_SECRET.`; if (state === 'ok') state = 'warn'; }
    }
    return { label: ad.label, state, detail, href: '/admin/routing' };
  });

  // ---- Section: services
  const serviceItems: Item[] = SERVICE_CODES.map((code) => {
    const list = (slots ?? []).filter((s) => s.service_code === code).map((s) => s.provider_code as string);
    const svc = services?.find((s) => s.code === code);
    const usable = list.filter((p) => getAdapter(p) && slots?.some((s) => s.provider_code === p && s.service_code === code && s.is_active) && providers?.find((x) => x.code === p)?.is_active);
    const rows = (products ?? []).filter((p) => p.service_code === code && p.is_available && usable.includes(p.provider_code));
    const notes: string[] = [];
    if (code === 'data' && !activePlans) notes.push('no data plan is switched on (Pricing)');
    if (code === 'bulk_sms') {
      if (!Number(svc?.unit_price)) notes.push('set the price per SMS (Routing)');
      for (const u of usable) if (!rows.some((r) => r.provider_code === u && r.cost_price !== null)) notes.push(`enter ${NAMES[u] ?? u}'s cost per SMS (Pricing)`);
      if (!smsDef.sender) notes.push('no default sender name is set (Routing), so customers must request their own');
      else if (!smsDef.providers.length) notes.push('the default sender name is not marked as registered on any SMS provider (Routing)');
    }
    if (['airtime', 'electricity', 'betting'].includes(code) && rows.length && rows.every((r) => Number(r.discount_percent) === 0)) notes.push('no provider discount entered yet, so margins and cheapest-first routing are not meaningful (Pricing)');
    const routable = rows.length > 0 && !(code === 'data' && !activePlans) && !(code === 'bulk_sms' && !Number(svc?.unit_price));
    let state: State; let detail: string;
    if (!list.length) { state = 'todo'; detail = 'No provider is attached yet (Routing).'; }
    else if (!usable.length) { state = 'todo'; detail = 'No attached provider has keys set and is switched on yet.'; }
    else if (!rows.length) { state = 'todo'; detail = 'Provider keys are set but no products are listed. Sync the catalogue.'; }
    else if (svc?.is_enabled) { state = routable && !notes.length ? 'ok' : 'warn'; detail = `Open to customers via ${usable.map((u) => NAMES[u]).join(', ')}.${notes.length ? ' Still: ' + notes.join('; ') + '.' : ''}`; }
    else { state = 'todo'; detail = routable ? `Ready to switch on (${usable.map((u) => NAMES[u]).join(', ')}).${notes.length ? ' Recommended first: ' + notes.join('; ') + '.' : ''}` : `Not ready: ${notes.join('; ') || 'nothing to route to'}.`; }
    return { label: SERVICE_NAMES[code], state, detail, href: '/admin/routing' };
  });

  const cryptoSvc = services?.find((s) => s.code === 'crypto');
  const wdSvc = services?.find((s) => s.code === 'withdrawal');
  const wdSet = (wd?.value ?? {}) as { daily_limits?: Record<string, number> };
  const refSet = (ref?.value ?? {}) as { enabled?: boolean };
  const other: Item[] = [
    { label: 'Crypto', state: !usdt ? 'todo' : !usdt.is_enabled || !usdt.buy_rate_ngn || !usdt.sell_rate_ngn ? 'todo' : cryptoSvc?.is_enabled ? 'ok' : 'todo',
      detail: !usdt ? 'Add the USDT asset first with your buy and sell rates: every other coin is priced from it.' : !usdt.is_enabled ? 'USDT exists but is not listed. Switch it on.' : `${cryptoOn?.length ?? 0} asset(s) listed. ${cryptoSvc?.is_enabled ? 'Open to customers.' : 'Add networks and deposit addresses, then switch the service on from the Overview.'}`, href: '/admin/crypto' },
    { label: 'Bank withdrawals', state: !set('PAYSTACK_SECRET_KEY') ? 'todo' : wdSvc?.is_enabled ? 'ok' : 'todo',
      detail: wdSvc?.is_enabled ? `Open. Daily limits: Tier 1 ₦${Number(wdSet.daily_limits?.['1'] ?? 0).toLocaleString()}, Tier 2 ₦${Number(wdSet.daily_limits?.['2'] ?? 0).toLocaleString()}.` : 'Switched off. Before enabling: turn Paystack transfer OTP off, fund your Paystack balance, and test with a test key.', href: '/admin/withdrawals' },
    { label: 'Referral bonus', state: refSet.enabled ? 'ok' : 'warn', detail: refSet.enabled ? 'Programme is on.' : 'Programme is off. Optional: set the rules and switch it on.', href: '/admin/referrals' },
  ];

  const { data: balRow } = await d.from('app_settings').select('value').eq('key', 'balances').maybeSingle();
  const balAt = (balRow?.value as { at?: string } | undefined)?.at;
  const balFresh = balAt && Date.now() - new Date(balAt).getTime() < 30 * 60_000;
  const launch: Item[] = [
    { label: 'Alert channel', state: set('ALERT_WEBHOOK_URL') ? 'ok' : 'warn', detail: set('ALERT_WEBHOOK_URL') ? 'Alerts for low balances and provider failures go to your Slack or Discord channel.' : 'Set ALERT_WEBHOOK_URL (a Slack or Discord incoming webhook) so you hear about low balances and provider failures without opening the dashboard.', href: '/admin/safety' },
    { label: 'Balance tracking', state: balFresh ? 'ok' : 'warn', detail: balFresh ? `Last read ${formatDate(balAt!)}.` : 'No recent balance reading. It needs the background checker running and Paystack or provider keys set. Then set alert levels.', href: '/admin/safety' },
    { label: 'Support contact', state: set('NEXT_PUBLIC_SUPPORT_EMAIL') || set('NEXT_PUBLIC_SUPPORT_WHATSAPP') ? 'ok' : 'todo', detail: 'Set NEXT_PUBLIC_SUPPORT_EMAIL and/or NEXT_PUBLIC_SUPPORT_WHATSAPP so the Support page shows how to reach you. Also NEXT_PUBLIC_COMPANY_NAME and NEXT_PUBLIC_COMPANY_ADDRESS for the legal pages.', href: '/support' },
    { label: 'Email sending', state: 'warn', detail: "I cannot see this from here, so please check it yourself. Supabase's built-in email sender allows only a few emails an hour, which breaks sign-up confirmation and password reset once you have real users. Add your own SMTP under Authentication → SMTP, and put the link from the README in the email templates." },
    { label: 'Terms and Privacy', state: 'warn', detail: 'These are plain-language starting templates, not legal advice. Have a Nigerian lawyer review and adapt them (and the regulatory position for wallets, crypto and betting funding) before taking public money.', href: '/terms' },
  ];
  const all = [...foundation, ...payments, ...providerItems, ...serviceItems, ...other, ...launch];
  const ready = all.filter((i) => i.state === 'ok').length;

  const section = (title: string, items: Item[]) => (
    <>
      <h2>{title}</h2>
      <ul className="rows">
        {items.map((i) => (
          <li key={i.label} style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              <p className="rows-title" style={{ textTransform: 'none' }}>{i.href ? <Link href={i.href}>{i.label}</Link> : i.label}</p>
              {i.detail && <p className="muted">{i.detail}</p>}
            </div>
            <span className={`pill ${PILL[i.state]}`}>{TEXT[i.state]}</span>
          </li>
        ))}
      </ul>
    </>
  );

  const cron = `select cron.schedule('cravings-reconcile', '* * * * *', $$
  select net.http_post(
    url := '${base}/api/cron/reconcile',
    headers := jsonb_build_object('Authorization', 'Bearer <YOUR CRON_SECRET>')
  );
$$);`;

  return (
    <>
      <h1>Setup</h1>
      <p className="lede">Everything the platform needs before it takes real money. This page checks the live system each time you open it.</p>
      <dl className="stats"><div><dt>Ready</dt><dd>{ready} of {all.length}</dd></div></dl>

      {section('Foundation', foundation)}
      {section('Payments', payments)}
      {section('Providers', providerItems)}
      {section('Services', serviceItems)}
      {section('Crypto, withdrawals and referrals', other)}
      {section('Safety and launch readiness', launch)}

      <h2>Addresses to paste into other dashboards</h2>
      <ul className="rows">
        {[['Paystack webhook', `${base}/api/webhooks/paystack`], ['VTU.ng webhook', `${base}/api/webhooks/vtung`], ['Inlomax webhook', `${base}/api/webhooks/inlomax`], ['Supabase sign-in redirect', `${base}/auth/callback`]].map(([label, url]) => (
          <li key={label}><div><p className="rows-title" style={{ textTransform: 'none' }}>{label}</p><code>{url}</code></div><CopyButton text={url} /></li>
        ))}
      </ul>

      <h2>Background checker schedule</h2>
      <p className="muted">Vercel&apos;s free plan only runs jobs once a day, which is too slow. Supabase can do it every minute for free: enable the pg_cron and pg_net extensions (Database → Extensions), then run this in the SQL Editor, with your own CRON_SECRET in place of the placeholder.</p>
      <pre className="json">{cron}</pre>
      <CopyButton text={cron} label="Copy the SQL" />
    </>
  );
}
