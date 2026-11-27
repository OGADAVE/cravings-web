import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadWithdrawalConfig } from '@/lib/withdrawals';
import { formatDate, formatNGN } from '@/lib/format';
import { Notice } from '../notice';
import { recheckWithdrawal, resolveWithdrawal, saveWithdrawalSettings } from './actions';

export const metadata = { title: 'Withdrawals' };

export default async function AdminWithdrawalsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const cfg = await loadWithdrawalConfig();
  const canEdit = role === 'super_admin';
  const canResolve = role === 'super_admin' || role === 'finance';
  const d = createAdminClient();

  const [{ data: held }, { data: open }, { data: recent }] = await Promise.all([
    d.from('bank_withdrawals').select('*').eq('status', 'needs_review').order('created_at'),
    d.from('bank_withdrawals').select('*').in('status', ['submitting', 'processing', 'unknown']).order('created_at'),
    d.from('bank_withdrawals').select('id, amount, status, account_name, bank_name, created_at').in('status', ['success', 'failed']).order('created_at', { ascending: false }).limit(15),
  ]);
  const ids = [...new Set([...(held ?? []), ...(open ?? [])].map((w) => w.user_id))];
  const { data: names } = ids.length ? await d.from('profiles').select('id, full_name').in('id', ids) : { data: [] as { id: string; full_name: string | null }[] };
  const who = (id: string) => names?.find((n) => n.id === id)?.full_name || id.slice(0, 8);

  const card = (w: any, resolvable: boolean) => (
    <li key={w.id} className="panel">
      <div>
        <p className="rows-title">{formatNGN(w.amount)} to {w.account_name} · {w.bank_name} {w.account_number}</p>
        <p className="muted">{who(w.user_id)} · {formatDate(w.created_at)} · {w.status}</p>
        <p className="muted">Our reference <code>{w.reference}</code> · Paystack <code>{w.provider_reference ?? 'none yet'}</code></p>
        {w.failure_reason && <p className="muted">{w.failure_reason}</p>}
      </div>
      {role !== 'viewer' && (
        <form action={recheckWithdrawal}><input type="hidden" name="id" value={w.id} /><button className="btn-ghost">Ask Paystack again now</button></form>
      )}
      {resolvable && canResolve && (
        <form action={resolveWithdrawal} className="form">
          <input type="hidden" name="id" value={w.id} />
          <fieldset className="field">
            <legend>What does Paystack show?</legend>
            <div className="choices">
              <label className="choice"><input type="radio" name="outcome" value="paid" /><span>It was paid</span></label>
              <label className="choice"><input type="radio" name="outcome" value="refund" /><span>It was not paid</span></label>
            </div>
          </fieldset>
          <label className="check"><input type="checkbox" name="checked" /> I checked this transfer in the Paystack dashboard</label>
          <button className="btn btn-sm">Record outcome</button>
        </form>
      )}
    </li>
  );

  return (
    <>
      <h1>Withdrawals</h1>
      <p className="lede">Customers withdraw to a bank account in their own name through Paystack Transfers.</p>
      <Notice notice={sp.notice} error={sp.error} />

      <h2>Held for review</h2>
      <p className="muted">The customer is still debited and nothing has been resent. Check Paystack&apos;s dashboard for the reference, then record what you found.</p>
      {(held ?? []).length === 0 ? <p className="empty">Nothing is held.</p> : <ul className="stack">{held!.map((w) => card(w, true))}</ul>}

      {(open ?? []).length > 0 && (<><h2>In progress</h2><ul className="stack">{open!.map((w) => card(w, false))}</ul></>)}

      <form action={saveWithdrawalSettings} className="panel">
        <h2>Settings</h2>
        <label className="check"><input type="checkbox" name="enabled" defaultChecked={cfg.enabled} disabled={!canEdit} /> Open to customers</label>
        <div className="grid">
          <label className="field"><span>Smallest withdrawal (₦)</span><input className="input" type="number" name="min" defaultValue={cfg.min} disabled={!canEdit} /></label>
          <label className="field"><span>Largest withdrawal (₦)</span><input className="input" type="number" name="max" defaultValue={cfg.max} disabled={!canEdit} /></label>
          <label className="field"><span>Fee type</span>
            <select className="input" name="feeType" defaultValue={cfg.feeType} disabled={!canEdit}><option value="flat">Fixed ₦ amount</option><option value="percent">Percent</option></select>
          </label>
          <label className="field"><span>Fee value</span><input className="input" type="number" step="0.01" name="feeValue" defaultValue={cfg.feeValue} disabled={!canEdit} /></label>
          <label className="field"><span>Verification tier required</span><input className="input" type="number" min={0} max={2} name="minTier" defaultValue={cfg.minTier} disabled={!canEdit} /></label>
          <label className="field"><span>Daily limit, Tier 1 (₦)</span><input className="input" type="number" name="limit1" defaultValue={cfg.dailyLimits['1'] ?? 500000} disabled={!canEdit} /></label>
          <label className="field"><span>Daily limit, Tier 2 (₦)</span><input className="input" type="number" name="limit2" defaultValue={cfg.dailyLimits['2'] ?? 5000000} disabled={!canEdit} /></label>
        </div>
        <label className="check"><input type="checkbox" name="nameMatch" defaultChecked={cfg.requireNameMatch} disabled={!canEdit} /> Only allow withdrawals to an account in the customer&apos;s own name</label>
        <p className="muted">
          Paystack needs: a business account that is allowed to send transfers, a funded Paystack balance, and transfer OTP switched off
          (otherwise transfers wait for a code and are abandoned). If you turned on Paystack&apos;s IP whitelisting, requests from Vercel will be refused unless you have a static IP.
        </p>
        {canEdit && <button className="btn">Save settings</button>}
      </form>

      {(recent ?? []).length > 0 && (
        <>
          <h2>Recently finished</h2>
          <ul className="rows">
            {recent!.map((w) => (
              <li key={w.id}><div><p className="rows-title">{formatNGN(w.amount)} to {w.account_name}</p><p className="muted">{w.bank_name} · {formatDate(w.created_at)}</p></div><span className={`pill pill-${w.status === 'success' ? 'success' : 'failed'}`}>{w.status === 'success' ? 'Paid' : 'Refunded'}</span></li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
