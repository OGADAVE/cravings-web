import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter } from '@/lib/purchases/adapters';
import { formatDate } from '@/lib/format';
import { Notice } from '../notice';
import { resetProviderHealth, saveServiceRouting, setSenderStatus, syncProvider, syncSenderIds, toggleProvider } from './actions';

export const metadata = { title: 'Routing' };

const NAMES: Record<string, string> = { vtpass: 'VTpass', inlomax: 'Inlomax', vtung: 'VTU.ng', termii: 'Termii' };
const CODES = ['vtpass', 'inlomax', 'vtung', 'termii'];
const POSITION = ['Primary', 'Secondary', 'Tertiary'];
const SERVICES: { code: string; title: string; providers: string[] }[] = [
  { code: 'airtime', title: 'Airtime', providers: ['vtpass', 'inlomax', 'vtung'] },
  { code: 'data', title: 'Data', providers: ['vtpass', 'inlomax', 'vtung'] },
  { code: 'electricity', title: 'Electricity', providers: ['vtpass', 'vtung'] },
  { code: 'betting', title: 'Betting', providers: ['vtung'] },
  { code: 'bulk_sms', title: 'Bulk SMS', providers: ['termii'] },
];

export default async function RoutingPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin();
  const { notice, error } = await searchParams;
  const canEdit = role === 'super_admin';
  const d = createAdminClient();

  const [{ data: providers }, { data: services }, { data: slots }, { data: senders }] = await Promise.all([
    d.from('providers').select('code, is_active, health_status, consecutive_failures, circuit_open_until').in('code', CODES),
    d.from('services').select('*').in('code', SERVICES.map((s) => s.code)),
    d.from('provider_services').select('provider_code, service_code, priority, is_active'),
    d.from('sms_sender_ids').select('id, sender_id, company, use_case, status, created_at').order('created_at', { ascending: false }).limit(30),
  ]);
  const lastSync = Object.fromEntries(await Promise.all(CODES.map(async (c) => {
    const { data } = await d.from('provider_products').select('last_synced_at').eq('provider_code', c).not('last_synced_at', 'is', null).order('last_synced_at', { ascending: false }).limit(1);
    return [c, data?.[0]?.last_synced_at as string | undefined] as const;
  })));
  const now = new Date().toISOString();

  return (
    <>
      <h1>Routing</h1>
      <p className="lede">Decide which provider handles each service, and in what order the others take over.</p>
      <Notice notice={notice} error={error} />

      <h2>Providers</h2>
      <ul className="rows">
        {CODES.map((c) => {
          const p = providers?.find((x) => x.code === c);
          const hasKeys = Boolean(getAdapter(c));
          const paused = p?.circuit_open_until && p.circuit_open_until > now;
          const sms = c === 'termii';
          return (
            <li key={c} className="provider">
              <div>
                <p className="rows-title">{NAMES[c]}</p>
                <p className="muted">
                  {hasKeys ? 'API keys set' : 'No API keys set, so routing skips it'}
                  {sms ? '' : ` · catalogue ${lastSync[c] ? `synced ${formatDate(lastSync[c]!)}` : 'never synced'}`}
                </p>
                <p className="muted">
                  Health: {p?.health_status ?? 'unknown'}{paused ? `, paused until ${formatDate(p!.circuit_open_until!)}` : ''}
                  {p?.consecutive_failures ? ` · ${p.consecutive_failures} recent failure(s)` : ''}
                </p>
              </div>
              <div className="actions">
                <span className={`pill ${p?.is_active ? 'pill-ok' : ''}`}>{p?.is_active ? 'On' : 'Off'}</span>
                {canEdit && (
                  <>
                    {sms ? (
                      <form action={syncSenderIds}><button className="btn-ghost" disabled={!hasKeys}>Sync sender names</button></form>
                    ) : (
                      <form action={syncProvider}><input type="hidden" name="provider" value={c} /><button className="btn-ghost" disabled={!hasKeys}>Sync catalogue</button></form>
                    )}
                    <form action={toggleProvider}>
                      <input type="hidden" name="provider" value={c} /><input type="hidden" name="enable" value={String(!p?.is_active)} />
                      <button className="btn-ghost">{p?.is_active ? 'Turn off' : 'Turn on'}</button>
                    </form>
                    {(paused || p?.consecutive_failures) ? (
                      <form action={resetProviderHealth}><input type="hidden" name="provider" value={c} /><button className="btn-ghost">Reset health</button></form>
                    ) : null}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {SERVICES.map(({ code, title, providers: list }) => {
        const svc = services?.find((s) => s.code === code);
        if (!svc) return null;
        const mine = slots?.filter((s) => s.service_code === code) ?? [];
        const showRange = code !== 'data' && code !== 'bulk_sms';
        const showFee = code === 'electricity' || code === 'betting';
        return (
          <form key={code} action={saveServiceRouting} className="panel">
            <input type="hidden" name="code" value={code} />
            <h2>{title}</h2>
            <label className="check"><input type="checkbox" name="enabled" defaultChecked={svc.is_enabled} disabled={!canEdit} /> Open to customers</label>

            <div className="grid">
              <label className="field"><span>How to pick a provider</span>
                <select className="input" name="strategy" defaultValue={svc.routing_strategy} disabled={!canEdit}>
                  <option value="priority">Follow the order below</option>
                  <option value="cheapest">Cheapest first</option>
                </select>
              </label>
              <label className="field"><span>Most providers to try per order</span>
                <input className="input" type="number" min={1} max={5} name="maxAttempts" defaultValue={svc.max_attempts} disabled={!canEdit} />
              </label>
              {showRange && (
                <>
                  <label className="field"><span>Smallest amount (₦)</span><input className="input" type="number" name="min" defaultValue={svc.min_amount ?? ''} disabled={!canEdit} /></label>
                  <label className="field"><span>Largest amount (₦)</span><input className="input" type="number" name="max" defaultValue={svc.max_amount ?? ''} disabled={!canEdit} /></label>
                </>
              )}
              {(code === 'data' || showFee) && (
                <>
                  <label className="field"><span>{showFee ? 'Customer service fee' : 'Margin on new plans'}</span>
                    <select className="input" name="marginType" defaultValue={svc.margin_type} disabled={!canEdit}>
                      <option value="percent">Percent</option><option value="flat">Fixed ₦ amount</option>
                    </select>
                  </label>
                  <label className="field"><span>{showFee ? 'Fee value' : 'Margin value'}</span><input className="input" type="number" step="0.01" min={0} name="marginValue" defaultValue={svc.margin_value} disabled={!canEdit} /></label>
                </>
              )}
              {code === 'bulk_sms' && (
                <label className="field"><span>Price per SMS part per number (₦)</span><input className="input" type="number" step="0.01" min={0} name="unitPrice" defaultValue={svc.unit_price ?? ''} disabled={!canEdit} /></label>
              )}
            </div>

            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Provider</th><th>Position</th><th>Use for {title.toLowerCase()}</th></tr></thead>
                <tbody>
                  {list.map((c, i) => {
                    const slot = mine.find((s) => s.provider_code === c);
                    return (
                      <tr key={c}>
                        <td>{NAMES[c]}</td>
                        <td>
                          <select className="input" name={`prio_${c}`} defaultValue={slot?.priority ?? i + 1} disabled={!canEdit}>
                            {list.map((_, n) => <option key={n} value={n + 1}>{n + 1} · {POSITION[n]}</option>)}
                          </select>
                        </td>
                        <td><label className="check"><input type="checkbox" name={`active_${c}`} defaultChecked={slot?.is_active ?? true} disabled={!canEdit} /> Active</label></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted">
              {list.length === 1
                ? `Only ${NAMES[list[0]]} offers this, so there is no fallback if it is down. `
                : 'A provider is only tried when it is switched on, has API keys, lists the product, is not paused after repeated timeouts, and costs no more than the customer pays. '}
              Another provider is only used after the previous one has confirmed it did not deliver.
            </p>
            {canEdit && <button className="btn">Save {title.toLowerCase()}</button>}
          </form>
        );
      })}

      <h2>SMS sender name requests</h2>
      {(senders ?? []).length === 0 ? <p className="empty">No requests yet.</p> : (
        <ul className="rows">
          {senders!.map((s) => (
            <li key={s.id} className="plan-row">
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>{s.sender_id} <span className="muted">· {s.company}</span></p>
                <p className="muted">{s.use_case} · {formatDate(s.created_at)}</p>
              </div>
              <div className="actions">
                <span className={`pill ${s.status === 'approved' ? 'pill-ok' : s.status === 'rejected' ? 'pill-failed' : 'pill-pending'}`}>{s.status}</span>
                {canEdit && s.status === 'pending' && (
                  <form action={setSenderStatus} className="inline-form">
                    <input type="hidden" name="id" value={s.id} />
                    <button className="btn btn-sm" name="status" value="approved">Approve</button>
                    <button className="btn-ghost" name="status" value="rejected">Reject</button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Approve only names already approved on the Termii account, or use Sync sender names to copy Termii&apos;s decisions.</p>
    </>
  );
}
