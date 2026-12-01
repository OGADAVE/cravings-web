import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { listAdapters } from '@/lib/purchases/adapters';
import { securitySettings } from '@/lib/pin';
import { formatDate, formatNGN } from '@/lib/format';
import { Notice } from '../notice';
import { saveAlertThresholds, saveSecuritySettings, sendTestAlert } from './actions';

export const metadata = { title: 'Safety' };

export default async function SafetyPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin(['super_admin', 'finance']);
  const sp = await searchParams;
  const canEdit = role === 'super_admin';
  const d = createAdminClient();
  const sec = await securitySettings();
  const [{ data: alertRow }, { data: balRow }] = await Promise.all([
    d.from('app_settings').select('value').eq('key', 'alerts').maybeSingle(),
    d.from('app_settings').select('value').eq('key', 'balances').maybeSingle(),
  ]);
  const thresholds = ((alertRow?.value ?? {}) as { thresholds?: Record<string, number> }).thresholds ?? {};
  const bal = (balRow?.value ?? {}) as { at?: string; items?: { key: string; amount: number | null; currency: string }[] };
  const tracked = [
    ...(process.env.PAYSTACK_SECRET_KEY ? [{ key: 'paystack', label: 'Paystack (money for withdrawals)' }] : []),
    ...listAdapters().filter((a) => a.hasBalance && a.configured).map((a) => ({ key: a.code, label: a.label })),
  ];
  const noApi = listAdapters().filter((a) => a.configured && !a.hasBalance).map((a) => a.label);

  return (
    <>
      <h1>Safety</h1>
      <p className="lede">Protection for customers&apos; money, and warnings for you.</p>
      <Notice notice={sp.notice} error={sp.error} />

      <form action={saveSecuritySettings} className="panel">
        <h2 style={{ margin: 0 }}>Transaction PIN</h2>
        <p className="muted">Bank withdrawals and crypto withdrawals always need the customer&apos;s 4-digit PIN. You choose when other actions do.</p>
        <div className="grid">
          <label className="field"><span>Purchases of this amount or more need the PIN (₦)</span>
            <input className="input" type="number" min={0} name="threshold" defaultValue={sec.purchaseThreshold} disabled={!canEdit} />
          </label>
        </div>
        <label className="check"><input type="checkbox" name="trades" defaultChecked={sec.tradesNeedPin} disabled={!canEdit} /> Crypto trades need the PIN</label>
        <p className="muted">Currently: purchases from {formatNGN(sec.purchaseThreshold)} up. Use 0 to ask for the PIN on every purchase, or a very large number to switch it off for purchases.</p>
        {canEdit && <button className="btn">Save PIN settings</button>}
      </form>

      <h2>Alerts</h2>
      <section className="panel" style={{ marginTop: '0.5rem' }}>
        <p>
          <span className={`pill ${process.env.ALERT_WEBHOOK_URL ? 'pill-ok' : 'pill-pending'}`}>{process.env.ALERT_WEBHOOK_URL ? 'Alert channel connected' : 'No alert channel yet'}</span>
        </p>
        <p className="muted">
          We post to a Slack or Discord channel when a balance runs low or a provider reports that it is out of funds or rejecting our credentials.
          Create an incoming webhook in Slack or Discord and set its address as ALERT_WEBHOOK_URL in Vercel. The same problem is only reported once every 6 hours.
        </p>
        {canEdit && process.env.ALERT_WEBHOOK_URL && <form action={sendTestAlert}><button className="btn-ghost">Send a test alert</button></form>}
      </section>

      <form action={saveAlertThresholds} className="panel">
        <h2 style={{ margin: 0 }}>Low-balance levels</h2>
        <p className="muted">When a balance we can read falls below its level, you are alerted. Balances are refreshed about every 10 minutes{bal.at ? ` (last ${formatDate(bal.at)})` : ''}.</p>
        {tracked.length === 0 ? <p className="empty">No balance can be read yet. Add the Paystack key or a provider's keys first.</p> : (
          <div className="grid">
            {tracked.map((t) => {
              const reading = bal.items?.find((i) => i.key === t.key);
              return (
                <label key={t.key} className="field">
                  <input type="hidden" name="keys" value={t.key} />
                  <span>{t.label}: alert below (₦){reading?.amount != null ? ` · now ${formatNGN(reading.amount)}` : ' · not read yet'}</span>
                  <input className="input" type="number" min={0} step="any" name={`th_${t.key}`} defaultValue={thresholds[t.key] ?? ''} disabled={!canEdit} />
                </label>
              );
            })}
          </div>
        )}
        {noApi.length > 0 && <p className="muted">{noApi.join(', ')} do not offer a balance we can read. Check their dashboards yourself. You are still alerted if one of them reports insufficient funds.</p>}
        {canEdit && tracked.length > 0 && <button className="btn">Save levels</button>}
      </form>
    </>
  );
}
