import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate } from '@/lib/format';
import { Notice } from '../../notice';
import { completeWithdrawal, confirmDeposit, rejectTransfer } from './actions';

export const metadata = { title: 'Crypto transfers' };

export default async function TransfersAdminPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const canAct = role === 'super_admin' || role === 'finance';
  const d = createAdminClient();
  const [{ data: pending }, { data: recent }] = await Promise.all([
    d.from('crypto_transfers').select('*').eq('status', 'pending').order('created_at'),
    d.from('crypto_transfers').select('id, direction, asset, amount, status, tx_hash, admin_note, reviewed_at').neq('status', 'pending').order('reviewed_at', { ascending: false }).limit(15),
  ]);
  const nets = await d.from('crypto_networks').select('id, code, name').in('id', [...new Set((pending ?? []).map((t) => t.network_id))]);
  const netName = (id: string) => nets.data?.find((n) => n.id === id)?.name ?? id;
  const { data: profiles } = await d.from('profiles').select('id, full_name').in('id', [...new Set((pending ?? []).map((t) => t.user_id))]);
  const who = (id: string) => profiles?.find((p) => p.id === id)?.full_name || id.slice(0, 8);

  return (
    <>
      <h1>Crypto deposits and withdrawals</h1>
      <p className="muted"><Link href="/admin/crypto">Back to crypto settings</Link></p>
      <Notice notice={sp.notice} error={sp.error} />

      {(pending ?? []).length === 0 ? <p className="empty">Nothing is waiting.</p> : (
        <ul className="stack">
          {pending!.map((t) => (
            <li key={t.id} className="panel">
              <div>
                <p className="rows-title">{t.direction} · {t.amount} {t.asset} · {netName(t.network_id)}</p>
                <p className="muted">{who(t.user_id)} · {formatDate(t.created_at)}</p>
                {t.direction === 'deposit' ? (
                  <>
                    <p className="muted">Reported hash: <code>{t.tx_hash}</code></p>
                    <p className="muted">Sent to: <code>{t.address}</code></p>
                  </>
                ) : (
                  <>
                    <p className="muted">Send to: <code>{t.address}</code>{t.memo ? ` · memo ${t.memo}` : ''}</p>
                    <p className="muted">Customer was debited {Number(t.amount) + Number(t.fee)} {t.asset} (includes fee {t.fee}). Send exactly {t.amount} {t.asset}.</p>
                  </>
                )}
              </div>
              {canAct ? (
                <div className="stack">
                  {t.direction === 'deposit' ? (
                    <form action={confirmDeposit} className="form">
                      <input type="hidden" name="id" value={t.id} />
                      <label className="field"><span>Amount that arrived ({t.asset})</span><input className="input input-sm" name="amount" type="number" step="any" defaultValue={t.amount} /></label>
                      <label className="check"><input type="checkbox" name="checked" /> I checked the transaction arrived at our address, on this network, with enough confirmations, and that it belongs to this customer</label>
                      <button className="btn btn-sm">Confirm and credit</button>
                    </form>
                  ) : (
                    <form action={completeWithdrawal} className="form">
                      <input type="hidden" name="id" value={t.id} />
                      <label className="field"><span>Transaction hash of what you sent</span><input className="input" name="tx_hash" /></label>
                      <button className="btn btn-sm">Mark as sent</button>
                    </form>
                  )}
                  <form action={rejectTransfer} className="inline-form">
                    <input type="hidden" name="id" value={t.id} />
                    <input className="input" name="note" placeholder="Reason shown to the customer" />
                    <button className="btn-ghost">Decline</button>
                  </form>
                </div>
              ) : <p className="muted">Only finance and super admins can process these.</p>}
            </li>
          ))}
        </ul>
      )}

      {(recent ?? []).length > 0 && (
        <>
          <h2>Recently handled</h2>
          <ul className="rows">
            {recent!.map((t) => (
              <li key={t.id}>
                <div><p className="rows-title">{t.direction} · {t.amount} {t.asset}</p><p className="muted">{t.reviewed_at ? formatDate(t.reviewed_at) : ''}{t.admin_note ? ` · ${t.admin_note}` : ''}</p></div>
                <span className={`pill pill-${t.status === 'completed' ? 'success' : 'failed'}`}>{t.status}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
