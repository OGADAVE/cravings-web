import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate, formatNGN } from '@/lib/format';
import { Notice } from '../notice';
import { payReferral, rejectReferral, saveReferralSettings } from './actions';

export const metadata = { title: 'Referrals' };
const STATUSES = ['pending', 'paid', 'expired', 'ineligible'];

export default async function ReferralsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string; status?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const canEdit = role === 'super_admin';
  const canAct = role === 'super_admin' || role === 'finance';
  const d = createAdminClient();
  const { data: set } = await d.from('app_settings').select('value').eq('key', 'referral').maybeSingle();
  const s = (set?.value ?? {}) as Record<string, any>;

  let q = d.from('referrals').select('id, referrer_id, referred_id, bonus_amount, bonus_status, paid_at, note, created_at');
  if (sp.status && STATUSES.includes(sp.status)) q = q.eq('bonus_status', sp.status);
  const { data: rows } = await q.order('created_at', { ascending: false }).limit(60);
  const ids = [...new Set((rows ?? []).flatMap((r) => [r.referrer_id, r.referred_id]))];
  const { data: names } = ids.length ? await d.from('profiles').select('id, full_name').in('id', ids) : { data: [] as { id: string; full_name: string | null }[] };
  const nm = (id: string) => names?.find((n) => n.id === id)?.full_name || id.slice(0, 8);
  const { data: owed } = await d.from('wallets').select('balance').eq('currency', 'REFERRAL');
  const totalEarnings = (owed ?? []).reduce((n, w) => n + Number(w.balance), 0);

  return (
    <>
      <h1>Referrals</h1>
      <p className="lede">A bonus is paid to the person who invited a customer when that customer makes a qualifying deposit.</p>
      <Notice notice={sp.notice} error={sp.error} />
      <p className="muted">Referral earnings currently owed to customers: <strong>{formatNGN(totalEarnings)}</strong>. Customers move them into their wallet themselves.</p>

      <form action={saveReferralSettings} className="panel">
        <h2>Rules</h2>
        <label className="check"><input type="checkbox" name="enabled" defaultChecked={Boolean(s.enabled)} disabled={!canEdit} /> Programme is on</label>
        <div className="grid">
          <label className="field"><span>Bonus for the inviter (₦)</span><input className="input" type="number" step="any" name="bonus" defaultValue={s.bonus_ngn ?? 500} disabled={!canEdit} /></label>
          <label className="field"><span>Welcome bonus for the new customer (₦)</span><input className="input" type="number" step="any" name="refereeBonus" defaultValue={s.referee_bonus_ngn ?? 0} disabled={!canEdit} /></label>
          <label className="field"><span>Qualifying deposit at least (₦)</span><input className="input" type="number" step="any" name="minDeposit" defaultValue={s.min_deposit_ngn ?? 1000} disabled={!canEdit} /></label>
          <label className="field"><span>Must deposit within (days of joining)</span><input className="input" type="number" name="windowDays" defaultValue={s.window_days ?? 30} disabled={!canEdit} /></label>
          <label className="field"><span>Most bonuses per inviter each month (0 = no limit)</span><input className="input" type="number" name="cap" defaultValue={s.monthly_cap_per_referrer ?? 50} disabled={!canEdit} /></label>
          <label className="field"><span>Smallest amount customers can move to their wallet (₦)</span><input className="input" type="number" step="any" name="minClaim" defaultValue={s.min_claim_ngn ?? 0} disabled={!canEdit} /></label>
          <label className="field"><span>Inviter must be verified to tier</span><input className="input" type="number" min={0} max={2} name="referrerTier" defaultValue={s.referrer_min_kyc_tier ?? 0} disabled={!canEdit} /></label>
        </div>
        <p className="muted">Each new customer can only ever earn one bonus for their inviter, and it is paid once, whatever happens to the deposit afterwards. Suspended inviters are never paid automatically. Changes apply to deposits made from now on.</p>
        {canEdit && <button className="btn">Save rules</button>}
      </form>

      <h2>Referrals</h2>
      <div className="tabs" role="navigation" aria-label="Status">
        <Link className="tab" aria-current={!sp.status ? 'page' : undefined} href="/admin/referrals">All</Link>
        {STATUSES.map((x) => <Link key={x} className="tab" aria-current={sp.status === x ? 'page' : undefined} href={`/admin/referrals?status=${x}`} style={{ textTransform: 'capitalize' }}>{x}</Link>)}
      </div>
      {(rows ?? []).length === 0 ? <p className="empty" style={{ marginTop: '1rem' }}>No referrals here.</p> : (
        <ul className="rows" style={{ marginTop: '1rem' }}>
          {rows!.map((r) => (
            <li key={r.id} className="plan-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>
                  <Link href={`/admin/users/${r.referrer_id}`}>{nm(r.referrer_id)}</Link> invited <Link href={`/admin/users/${r.referred_id}`}>{nm(r.referred_id)}</Link>
                </p>
                <p className="muted">Joined {formatDate(r.created_at)}{r.paid_at ? ` · paid ${formatDate(r.paid_at)}` : ''}{r.note ? ` · ${r.note}` : ''}</p>
              </div>
              <div className="rows-end">
                <span className={`pill pill-${r.bonus_status === 'paid' ? 'success' : r.bonus_status === 'pending' ? 'pending' : 'failed'}`}>{r.bonus_status}</span>
                {r.bonus_status === 'paid' && <p className="muted">{formatNGN(r.bonus_amount)}</p>}
                {canAct && (r.bonus_status === 'pending' || r.bonus_status === 'expired') && (
                  <>
                    <form action={payReferral} className="inline-form">
                      <input type="hidden" name="id" value={r.id} />
                      <input className="input input-sm" type="number" step="any" name="amount" defaultValue={s.bonus_ngn ?? 500} aria-label="Bonus amount" />
                      <input className="input" name="note" placeholder="Reason for paying now" />
                      <button className="btn btn-sm">Pay now</button>
                    </form>
                    <form action={rejectReferral} className="inline-form">
                      <input type="hidden" name="id" value={r.id} />
                      <input className="input" name="note" placeholder="Reason" />
                      <button className="btn-ghost">Not eligible</button>
                    </form>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
