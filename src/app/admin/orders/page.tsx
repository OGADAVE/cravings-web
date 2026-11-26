import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate, formatNGN } from '@/lib/format';
import { Notice } from '../notice';
import { resolveHeldOrder } from './actions';

export const metadata = { title: 'Held orders' };

export default async function HeldOrdersPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const canResolve = role === 'super_admin' || role === 'finance';
  const d = createAdminClient();

  const stuckCutoff = new Date(Date.now() - 15 * 60_000).toISOString();
  const [{ data: held }, { data: slow }] = await Promise.all([
    d.from('vtu_orders').select('*').eq('status', 'needs_review').order('created_at'),
    d.from('vtu_orders').select('id, service_type, recipient, amount, provider, created_at').eq('status', 'processing').lt('created_at', stuckCutoff).order('created_at').limit(20),
  ]);
  const ids = (held ?? []).map((o) => o.id);
  const { data: attempts } = ids.length
    ? await d.from('purchase_attempts').select('*').in('order_id', ids).order('attempt_no')
    : { data: [] as any[] };

  return (
    <>
      <h1>Held orders</h1>
      <p className="lede">
        These purchases could not be confirmed automatically. The customer&apos;s money is still debited and nothing has been resent.
        Check the provider&apos;s own dashboard for the request reference, then record what you found.
      </p>
      <Notice notice={sp.notice} error={sp.error} />

      {(held ?? []).length === 0 ? <p className="empty">Nothing is waiting for review.</p> : (
        <ul className="stack">
          {held!.map((o) => (
            <li key={o.id} className="panel">
              <div>
                <p className="rows-title">{String(o.service_type).replace('_', ' ')} · {String(o.network ?? '').toUpperCase()} · {formatNGN(o.amount)}</p>
                <p className="muted">To {o.recipient} · placed {formatDate(o.created_at)}</p>
                {o.failure_reason && <p className="muted">Why it is held: {o.failure_reason}</p>}
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>#</th><th>Provider</th><th>Our reference</th><th>Their reference</th><th>Status</th></tr></thead>
                  <tbody>
                    {(attempts ?? []).filter((a) => a.order_id === o.id).map((a) => (
                      <tr key={a.id}>
                        <td>{a.attempt_no}</td><td>{a.provider_code}</td>
                        <td><code>{a.request_ref}</code></td><td><code>{a.provider_reference ?? 'none received'}</code></td>
                        <td><span className="pill">{a.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {canResolve ? (
                <form action={resolveHeldOrder} className="form">
                  <input type="hidden" name="id" value={o.id} />
                  <fieldset className="field">
                    <legend>What does the provider show?</legend>
                    <div className="choices">
                      <label className="choice"><input type="radio" name="outcome" value="delivered" /><span>It was delivered</span></label>
                      <label className="choice"><input type="radio" name="outcome" value="refund" /><span>It was not delivered</span></label>
                    </div>
                  </fieldset>
                  <label className="check"><input type="checkbox" name="checked" /> I checked the provider&apos;s dashboard for this request</label>
                  <button className="btn btn-sm">Record outcome</button>
                </form>
              ) : <p className="muted">Only finance and super admins can resolve orders.</p>}
            </li>
          ))}
        </ul>
      )}

      {(slow ?? []).length > 0 && (
        <>
          <h2>Still processing after 15 minutes</h2>
          <ul className="rows">
            {slow!.map((o) => (
              <li key={o.id}>
                <div><p className="rows-title">{o.service_type} · {formatNGN(o.amount)}</p><p className="muted">To {o.recipient} · {o.provider} · {formatDate(o.created_at)}</p></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
