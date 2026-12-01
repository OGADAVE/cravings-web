import Link from 'next/link';
import { notFound } from 'next/navigation';
import { logAdminAction, requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate, formatNGN } from '@/lib/format';
import { Notice } from '../../notice';
import { adjustWallet, resetUserPin, reviewKyc, setSuspended } from '../actions';

export const metadata = { title: 'User' };

export default async function UserPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role, user: me } = await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const d = createAdminClient();

  const { data: p } = await d.from('profiles').select('*').eq('id', id).maybeSingle();
  if (!p) notFound();
  const [{ data: emails }, { data: wallets }, { data: txs }, { data: kyc }, { data: referredBy }, { data: referrals }] = await Promise.all([
    d.rpc('admin_user_emails', { p_ids: [id] }),
    d.from('wallets').select('currency, balance, locked_balance').eq('user_id', id).order('currency'),
    d.from('transactions').select('id, type, status, amount, currency, reference, created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(15),
    d.from('kyc_submissions').select('id, tier, status, documents, review_note, created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(5),
    p.referred_by ? d.from('profiles').select('id, full_name').eq('id', p.referred_by).maybeSingle() : Promise.resolve({ data: null }),
    d.from('referrals').select('referred_id, bonus_amount, bonus_status, created_at').eq('referrer_id', id).order('created_at', { ascending: false }).limit(20),
  ]);
  const refIds = (referrals ?? []).map((r) => r.referred_id);
  const { data: refProfiles } = refIds.length ? await d.from('profiles').select('id, full_name').in('id', refIds) : { data: [] as { id: string; full_name: string | null }[] };

  // Documents live in a private bucket: short-lived links, and every viewing is written to the audit log.
  const docLinks = new Map<string, string>();
  const paths = (kyc ?? []).flatMap((k) => (Array.isArray(k.documents) ? k.documents : []).map((x: any) => x?.path).filter((x: unknown): x is string => typeof x === 'string'));
  if (paths.length && (role === 'super_admin' || role === 'support')) {
    await Promise.all(paths.map(async (path) => {
      const { data } = await d.storage.from('kyc-documents').createSignedUrl(path, 120);
      if (data?.signedUrl) docLinks.set(path, data.signedUrl);
    }));
    await logAdminAction({ adminId: me.id, action: 'kyc.view_documents', targetTable: 'profiles', targetId: id, after: { files: paths.length } });
  }
  const KIND: Record<string, string> = { id_document: 'Government ID', selfie: 'Selfie', proof_of_address: 'Proof of address' };
  const email = (emails as { email: string }[] | null)?.[0]?.email ?? '';
  const canSuspend = role === 'super_admin' || role === 'support';
  const canMoney = role === 'super_admin' || role === 'finance';
  const nonce = crypto.randomUUID();
  const money = (c: string, n: number) => (c === 'NGN' ? formatNGN(n) : `${n.toLocaleString('en-US', { maximumFractionDigits: 8 })} ${c}`);

  return (
    <>
      <p className="muted"><Link href="/admin/users">All users</Link></p>
      <h1>{p.full_name || 'No name'}</h1>
      <Notice notice={sp.notice} error={sp.error} />
      <dl className="receipt">
        <div><dt>Email</dt><dd>{email}</dd></div>
        <div><dt>Phone</dt><dd>{p.phone ?? 'none'}</dd></div>
        <div><dt>Joined</dt><dd>{formatDate(p.created_at)}</dd></div>
        <div><dt>Verification</dt><dd>Level {p.kyc_tier} ({p.kyc_status})</dd></div>
        <div><dt>Referral code</dt><dd>{p.referral_code}</dd></div>
        <div><dt>Referred by</dt><dd>{referredBy ? <Link href={`/admin/users/${referredBy.id}`}>{referredBy.full_name || 'user'}</Link> : 'nobody'}</dd></div>
        <div><dt>Status</dt><dd>{p.is_suspended ? 'Suspended' : 'Active'}{p.is_admin ? ' · admin' : ''}</dd></div>
      </dl>

      {canSuspend && !p.is_admin && (
        <form action={setSuspended} className="inline-form">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="suspend" value={String(!p.is_suspended)} />
          {!p.is_suspended && <input className="input" name="reason" placeholder="Reason (kept in the audit log)" style={{ minWidth: '16rem' }} />}
          <button className={p.is_suspended ? 'btn btn-sm' : 'btn-ghost'}>{p.is_suspended ? 'Reinstate account' : 'Suspend account'}</button>
        </form>
      )}

      {canSuspend && !p.is_admin && (
        <form action={resetUserPin} className="inline-form" style={{ marginTop: '0.75rem' }}>
          <input type="hidden" name="id" value={id} />
          <button className="btn-ghost">Reset transaction PIN</button>
          <span className="muted">Use only after confirming it is really the customer.</span>
        </form>
      )}

      <h2>Wallets</h2>
      <ul className="rows">
        {(wallets ?? []).map((w) => (
          <li key={w.currency}><p className="rows-title">{w.currency}</p><p>{money(w.currency, Number(w.balance))}{Number(w.locked_balance) > 0 ? <span className="muted"> ({money(w.currency, Number(w.locked_balance))} locked)</span> : null}</p></li>
        ))}
      </ul>

      {canMoney && p.id !== me.id && (
        <form action={adjustWallet} className="panel">
          <h2>Adjust a wallet</h2>
          <p className="muted">For corrections only (a failed refund, a duplicate charge). The customer sees it in History and is notified. Every adjustment is logged with your name and reason.</p>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="nonce" value={nonce} />
          <div className="grid">
            <label className="field"><span>Wallet</span><select className="input" name="currency">{(wallets ?? []).map((w) => <option key={w.currency}>{w.currency}</option>)}</select></label>
            <label className="field"><span>Action</span><select className="input" name="direction"><option value="credit">Add money</option><option value="debit">Take money</option></select></label>
            <label className="field"><span>Amount</span><input className="input" type="number" step="any" min={0} name="amount" required /></label>
          </div>
          <label className="field"><span>Reason</span><textarea className="input" name="reason" rows={2} placeholder="For example: refund for failed airtime order CRV-VTU-..." required /></label>
          <label className="check"><input type="checkbox" name="checked" /> I have checked the records and this adjustment is correct</label>
          <button className="btn">Apply adjustment</button>
        </form>
      )}

      {(kyc ?? []).length > 0 && (
        <>
          <h2>Identity verification</h2>
          <ul className="stack">
            {kyc!.map((k) => (
              <li key={k.id} className="panel">
                <p className="rows-title">Level {k.tier} · <span className={`pill pill-${k.status === 'approved' ? 'success' : k.status === 'rejected' ? 'failed' : 'pending'}`}>{k.status}</span> <span className="muted">{formatDate(k.created_at)}</span></p>
                <ul className="rows flush">
                  {(Array.isArray(k.documents) ? k.documents : []).map((x: any, i: number) => (
                    <li key={i}>
                      <p>{KIND[x?.kind] ?? x?.kind ?? 'Document'} <span className="muted">{x?.mime ?? ''}</span></p>
                      {x?.path && docLinks.get(x.path)
                        ? <a href={docLinks.get(x.path)} target="_blank" rel="noopener noreferrer">Open (link expires in 2 minutes)</a>
                        : x?.path ? <span className="muted">Not available to your role</span>
                        : <details><summary>Details</summary><pre className="json">{JSON.stringify(x, null, 2)}</pre></details>}
                    </li>
                  ))}
                </ul>
                {k.review_note ? <p className="muted">Note: {k.review_note}</p> : null}
                {k.status === 'pending' && (role === 'super_admin' || role === 'support') && (
                  <form action={reviewKyc} className="inline-form">
                    <input type="hidden" name="user_id" value={id} /><input type="hidden" name="submission_id" value={k.id} />
                    <input className="input" name="note" placeholder="Reason (needed to reject)" />
                    <button className="btn btn-sm" name="decision" value="approve">Approve</button>
                    <button className="btn-ghost" name="decision" value="reject">Reject</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>Recent transactions</h2>
      {(txs ?? []).length === 0 ? <p className="empty">None yet.</p> : (
        <ul className="rows">
          {txs!.map((t) => (
            <li key={t.id}>
              <div><p className="rows-title"><Link href={`/admin/transactions/${t.id}`}>{t.type.replace(/_/g, ' ')}</Link></p><p className="muted">{formatDate(t.created_at)} · {t.reference ?? ''}</p></div>
              <div className="rows-end"><p>{money(t.currency, Number(t.amount))}</p><span className={`pill pill-${t.status}`}>{t.status}</span></div>
            </li>
          ))}
        </ul>
      )}

      <h2>Referrals</h2>
      {(referrals ?? []).length === 0 ? <p className="empty">No one has joined with this code.</p> : (
        <ul className="rows">
          {referrals!.map((r) => (
            <li key={r.referred_id}>
              <p><Link href={`/admin/users/${r.referred_id}`}>{refProfiles?.find((x) => x.id === r.referred_id)?.full_name || 'user'}</Link> <span className="muted">· {formatDate(r.created_at)}</span></p>
              <p className="muted">Bonus {formatNGN(r.bonus_amount)} ({r.bonus_status})</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
