import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { listAdapters } from '@/lib/purchases/adapters';
import { smsDefaults } from '@/lib/sms/senders';
import { formatDate } from '@/lib/format';
import { Notice } from '../notice';
import { linkProvider, resetProviderHealth, saveServiceRouting, saveSmsDefaults, setSenderStatus, syncProvider, syncSenderIds, toggleProvider, unlinkProvider } from './actions';

export const metadata = { title: 'Routing' };

const POSITION = ['Primary', 'Secondary', 'Tertiary', 'Fourth'];
const SERVICES: { code: string; title: string }[] = [
  { code: 'airtime', title: 'Airtime' }, { code: 'data', title: 'Data' }, { code: 'electricity', title: 'Electricity' },
  { code: 'betting', title: 'Betting' }, { code: 'bulk_sms', title: 'Bulk SMS' },
];
const MAX_PROVIDERS = 4;

export default async function RoutingPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin();
  const { notice, error } = await searchParams;
  const canEdit = role === 'super_admin';
  const d = createAdminClient();
  const adapters = listAdapters();
  const label = (code: string) => adapters.find((a) => a.code === code)?.label ?? code;

  const [{ data: providers }, { data: services }, { data: slots }, { data: senders }, smsDef] = await Promise.all([
    d.from('providers').select('code, is_active, health_status, consecutive_failures, circuit_open_until'),
    d.from('services').select('*').in('code', SERVICES.map((s) => s.code)),
    d.from('provider_services').select('provider_code, service_code, priority, is_active').order('priority'),
    d.from('sms_sender_ids').select('id, sender_id, company, use_case, status, approved_providers, created_at').order('created_at', { ascending: false }).limit(30),
    smsDefaults(),
  ]);
  const lastSync = Object.fromEntries(await Promise.all(adapters.map(async (a) => {
    const { data } = await d.from('provider_products').select('last_synced_at').eq('provider_code', a.code).not('last_synced_at', 'is', null).order('last_synced_at', { ascending: false }).limit(1);
    return [a.code, data?.[0]?.last_synced_at as string | undefined] as const;
  })));
  const now = new Date().toISOString();
  const smsAttached = (slots ?? []).filter((s) => s.service_code === 'bulk_sms').map((s) => s.provider_code as string);

  return (
    <>
      <h1>Routing</h1>
      <p className="lede">Choose which provider handles each service and in what order the others take over. Every provider that is built into the platform appears here.</p>
      <Notice notice={notice} error={error} />

      <h2>Providers</h2>
      <ul className="rows">
        {adapters.map((a) => {
          const p = providers?.find((x) => x.code === a.code);
          const paused = p?.circuit_open_until && p.circuit_open_until > now;
          const catalogue = a.supports.some((s) => s !== 'bulk_sms');
          return (
            <li key={a.code} className="provider">
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>{a.label}</p>
                <p className="muted">
                  Provides {a.supports.map((s) => s.replace('_', ' ')).join(', ')} · {a.configured ? 'API keys set' : 'API keys missing, so routing skips it'}
                  {catalogue ? ` · catalogue ${lastSync[a.code] ? `synced ${formatDate(lastSync[a.code]!)}` : 'never synced'}` : ''}
                </p>
                <p className="muted">
                  {p ? `Health: ${p.health_status}${paused ? `, paused until ${formatDate(p.circuit_open_until!)}` : ''}${p.consecutive_failures ? ` · ${p.consecutive_failures} recent failure(s)` : ''}` : 'Not switched on yet'}
                </p>
              </div>
              <div className="actions">
                <span className={`pill ${p?.is_active ? 'pill-ok' : ''}`}>{p?.is_active ? 'On' : 'Off'}</span>
                {canEdit && (
                  <>
                    {catalogue && <form action={syncProvider}><input type="hidden" name="provider" value={a.code} /><button className="btn-ghost" disabled={!a.configured}>Sync catalogue</button></form>}
                    {a.senderIdSync && <form action={syncSenderIds}><button className="btn-ghost" disabled={!a.configured}>Sync sender names</button></form>}
                    <form action={toggleProvider}>
                      <input type="hidden" name="provider" value={a.code} /><input type="hidden" name="enable" value={String(!p?.is_active)} />
                      <button className="btn-ghost">{p?.is_active ? 'Turn off' : 'Turn on'}</button>
                    </form>
                    {(paused || p?.consecutive_failures) ? <form action={resetProviderHealth}><input type="hidden" name="provider" value={a.code} /><button className="btn-ghost">Reset health</button></form> : null}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {SERVICES.map(({ code, title }) => {
        const svc = services?.find((s) => s.code === code);
        if (!svc) return null;
        const mine = (slots ?? []).filter((s) => s.service_code === code);
        const list = mine.map((s) => s.provider_code as string);
        const addable = adapters.filter((a) => a.supports.includes(code as any) && !list.includes(a.code));
        const showRange = code !== 'data' && code !== 'bulk_sms';
        const showFee = code === 'electricity' || code === 'betting';
        return (
          <section key={code} className="panel">
            <form action={saveServiceRouting} className="form" style={{ marginTop: 0 }}>
              <input type="hidden" name="code" value={code} />
              <h2 style={{ margin: 0 }}>{title}</h2>
              <label className="check"><input type="checkbox" name="enabled" defaultChecked={svc.is_enabled} disabled={!canEdit} /> Open to customers</label>
              <div className="grid">
                <label className="field"><span>How to pick a provider</span>
                  <select className="input" name="strategy" defaultValue={svc.routing_strategy} disabled={!canEdit}>
                    <option value="priority">Follow the order below</option><option value="cheapest">Cheapest first</option>
                  </select>
                </label>
                <label className="field"><span>Most providers to try per order</span>
                  <input className="input" type="number" min={1} max={5} name="maxAttempts" defaultValue={svc.max_attempts} disabled={!canEdit} />
                </label>
                {showRange && (<>
                  <label className="field"><span>Smallest amount (₦)</span><input className="input" type="number" name="min" defaultValue={svc.min_amount ?? ''} disabled={!canEdit} /></label>
                  <label className="field"><span>Largest amount (₦)</span><input className="input" type="number" name="max" defaultValue={svc.max_amount ?? ''} disabled={!canEdit} /></label>
                </>)}
                {(code === 'data' || showFee) && (<>
                  <label className="field"><span>{showFee ? 'Customer service fee' : 'Margin on new plans'}</span>
                    <select className="input" name="marginType" defaultValue={svc.margin_type} disabled={!canEdit}><option value="percent">Percent</option><option value="flat">Fixed ₦ amount</option></select>
                  </label>
                  <label className="field"><span>{showFee ? 'Fee value' : 'Margin value'}</span><input className="input" type="number" step="0.01" min={0} name="marginValue" defaultValue={svc.margin_value} disabled={!canEdit} /></label>
                </>)}
                {code === 'bulk_sms' && (
                  <label className="field"><span>Price per SMS part per number (₦)</span><input className="input" type="number" step="0.01" min={0} name="unitPrice" defaultValue={svc.unit_price ?? ''} disabled={!canEdit} /></label>
                )}
              </div>

              {list.length === 0 ? <p className="empty">No provider is attached yet. Attach one below.</p> : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Provider</th><th>Position</th><th>Use for {title.toLowerCase()}</th></tr></thead>
                    <tbody>
                      {list.map((c, i) => {
                        const slot = mine.find((s) => s.provider_code === c);
                        return (
                          <tr key={c}>
                            <td>{label(c)}</td>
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
              )}
              <p className="muted">
                {list.length === 1 ? `Only ${label(list[0])} is attached, so there is no fallback if it is down. ` : 'A provider is only tried when it is switched on, has API keys, lists the product, is not paused after repeated timeouts, and costs no more than the customer pays. '}
                Another provider is only used after the previous one has confirmed it did not deliver.
              </p>
              {canEdit && list.length > 0 && <button className="btn">Save {title.toLowerCase()}</button>}
            </form>

            {canEdit && (addable.length > 0 && list.length < MAX_PROVIDERS || list.length > 0) && (
              <div className="actions" style={{ justifyContent: 'flex-start', marginTop: '1rem', borderTop: '1px solid var(--border)', paddingTop: '1rem' }}>
                {addable.length > 0 && list.length < MAX_PROVIDERS && (
                  <form action={linkProvider} className="inline-form">
                    <input type="hidden" name="service" value={code} />
                    <select className="input input-sm" name="provider" style={{ width: 'auto' }} aria-label={`Attach a provider to ${title}`}>
                      {addable.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}
                    </select>
                    <button className="btn-ghost">Attach provider</button>
                  </form>
                )}
                {list.map((c) => (
                  <form key={c} action={unlinkProvider}>
                    <input type="hidden" name="service" value={code} /><input type="hidden" name="provider" value={c} />
                    <button className="btn-ghost">Remove {label(c)}</button>
                  </form>
                ))}
              </div>
            )}
          </section>
        );
      })}

      <h2>Bulk SMS sender names</h2>
      <p className="muted">A sender name has to be registered with each SMS provider before that provider can send with it. Tick every provider where it is registered; routing only uses those.</p>

      <form action={saveSmsDefaults} className="panel">
        <h2 style={{ margin: 0 }}>Default sender name</h2>
        <p className="muted">One name every customer may use without asking. Leave empty if customers must always request their own.</p>
        <div className="grid">
          <label className="field"><span>Sender name</span><input className="input" name="sender" defaultValue={smsDef.sender} placeholder="Cravings" maxLength={11} disabled={!canEdit} /></label>
        </div>
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          {smsAttached.map((c) => (
            <label key={c} className="check"><input type="checkbox" name="providers" value={c} defaultChecked={smsDef.providers.includes(c)} disabled={!canEdit} /> Registered on {label(c)}</label>
          ))}
        </div>
        {canEdit && <button className="btn">Save default sender</button>}
      </form>

      <h3 className="sub">Customer requests</h3>
      {(senders ?? []).length === 0 ? <p className="empty">No requests yet.</p> : (
        <ul className="rows">
          {senders!.map((s) => (
            <li key={s.id} className="plan-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>{s.sender_id} <span className="muted">· {s.company}</span></p>
                <p className="muted">{s.use_case} · {formatDate(s.created_at)}</p>
                {s.status === 'approved' && <p className="muted">Approved on: {(s.approved_providers as string[]).map(label).join(', ') || 'none'}</p>}
              </div>
              <div className="actions">
                <span className={`pill ${s.status === 'approved' ? 'pill-ok' : s.status === 'rejected' ? 'pill-failed' : 'pill-pending'}`}>{s.status}</span>
                {canEdit && s.status === 'pending' && (
                  <form action={setSenderStatus} className="inline-form">
                    <input type="hidden" name="id" value={s.id} />
                    {smsAttached.map((c) => <label key={c} className="check"><input type="checkbox" name="providers" value={c} /> {label(c)}</label>)}
                    <button className="btn btn-sm" name="status" value="approved">Approve</button>
                    <button className="btn-ghost" name="status" value="rejected">Reject</button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Termii can report its approvals: use Sync sender names. EbulkSMS has no way to report them, so register the name in your EbulkSMS dashboard, then approve it here.</p>
    </>
  );
}
