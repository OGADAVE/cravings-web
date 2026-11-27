import Link from 'next/link';
import { notFound } from 'next/navigation';
import { redact, requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate, formatNGN } from '@/lib/format';
import { Notice } from '../../notice';
import { recheckOrder, reverifyDeposit } from '../actions';

export const metadata = { title: 'Transaction' };

export default async function AdminTransactionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { role } = await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const d = createAdminClient();
  const { data: t } = await d.from('transactions').select('*').eq('id', id).maybeSingle();
  if (!t) notFound();

  const [{ data: user }, { data: order }, { data: deposit }, { data: crypto }, { data: transfer }] = await Promise.all([
    d.from('profiles').select('id, full_name').eq('id', t.user_id).maybeSingle(),
    d.from('vtu_orders').select('*').eq('transaction_id', id).maybeSingle(),
    d.from('deposits').select('*').eq('transaction_id', id).maybeSingle(),
    d.from('crypto_orders').select('*').eq('transaction_id', id).maybeSingle(),
    d.from('crypto_transfers').select('*').eq('transaction_id', id).maybeSingle(),
  ]);
  const { data: attempts } = order ? await d.from('purchase_attempts').select('*').eq('order_id', order.id).order('attempt_no') : { data: [] as any[] };
  const canSee = role === 'super_admin' || role === 'finance';
  const open = (attempts ?? []).some((a) => ['submitting', 'processing', 'unknown'].includes(a.status));
  const money = (c: string, n: number) => (c === 'NGN' ? formatNGN(n) : `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 })} ${c}`);

  return (
    <>
      <p className="muted"><Link href="/admin/transactions">All transactions</Link></p>
      <h1 style={{ textTransform: 'capitalize' }}>{t.type.replace(/_/g, ' ')}</h1>
      <Notice notice={sp.notice} error={sp.error} />
      <dl className="receipt">
        <div><dt>Customer</dt><dd>{user ? <Link href={`/admin/users/${user.id}`}>{user.full_name || user.id}</Link> : t.user_id}</dd></div>
        <div><dt>Status</dt><dd>{t.status}</dd></div>
        <div><dt>Amount</dt><dd>{money(t.currency, Number(t.amount))}</dd></div>
        {Number(t.fee) > 0 && <div><dt>Fee</dt><dd>{money(t.currency, Number(t.fee))}</dd></div>}
        <div><dt>Reference</dt><dd>{t.reference ?? 'none'}</dd></div>
        <div><dt>Provider</dt><dd>{t.provider ?? 'none'}</dd></div>
        <div><dt>Created</dt><dd>{formatDate(t.created_at)}</dd></div>
        {t.completed_at && <div><dt>Completed</dt><dd>{formatDate(t.completed_at)}</dd></div>}
        {t.failure_reason && <div><dt>Failure reason</dt><dd>{t.failure_reason}</dd></div>}
      </dl>

      {order && (
        <>
          <h2>Service order</h2>
          <dl className="receipt">
            <div><dt>Status</dt><dd>{order.status}{order.status === 'needs_review' ? <> · <Link href="/admin/orders">resolve under Held orders</Link></> : ''}</dd></div>
            <div><dt>To</dt><dd>{order.recipient}</dd></div>
            <div><dt>Charged</dt><dd>{formatNGN(order.amount)}</dd></div>
            <div><dt>Provider cost</dt><dd>{order.cost === null ? 'not yet known' : formatNGN(order.cost)}</dd></div>
            <div><dt>Margin</dt><dd>{order.cost === null ? '-' : formatNGN(Number(order.amount) - Number(order.cost))}</dd></div>
          </dl>
          <h2>Provider attempts</h2>
          {(attempts ?? []).length === 0 ? <p className="empty">No attempts were made.</p> : (
            <ul className="stack">
              {attempts!.map((a) => (
                <li key={a.id} className="panel">
                  <p className="rows-title">#{a.attempt_no} · {a.provider_code} · <span className="pill">{a.status}</span> <span className="muted">{formatDate(a.submitted_at)}</span></p>
                  <p className="muted">Our reference <code>{a.request_ref}</code> · theirs <code>{a.provider_reference ?? 'none'}</code>{a.failure_reason ? ` · ${a.failure_reason}` : ''}</p>
                  {canSee && a.response ? <details><summary>Provider response</summary><pre className="json">{JSON.stringify(redact(a.response), null, 2)}</pre></details> : null}
                </li>
              ))}
            </ul>
          )}
          {open && (
            <form action={recheckOrder}>
              <input type="hidden" name="tx" value={id} /><input type="hidden" name="order" value={order.id} />
              <button className="btn btn-sm">Ask the provider again now</button>
            </form>
          )}
        </>
      )}

      {deposit && (
        <>
          <h2>Paystack deposit</h2>
          <dl className="receipt">
            <div><dt>Status</dt><dd>{deposit.status}</dd></div>
            <div><dt>Channel</dt><dd>{deposit.channel ?? 'unknown'}</dd></div>
            <div><dt>Gateway fee</dt><dd>{formatNGN(deposit.gateway_fee)}</dd></div>
            {deposit.verified_at && <div><dt>Verified</dt><dd>{formatDate(deposit.verified_at)}</dd></div>}
          </dl>
          {canSee && deposit.raw_response ? <details><summary>Paystack response</summary><pre className="json">{JSON.stringify(redact(deposit.raw_response), null, 2)}</pre></details> : null}
          {deposit.status !== 'success' && canSee && (
            <form action={reverifyDeposit} style={{ marginTop: '0.75rem' }}>
              <input type="hidden" name="tx" value={id} /><input type="hidden" name="reference" value={deposit.reference} />
              <button className="btn btn-sm">Re-verify with Paystack</button>
            </form>
          )}
        </>
      )}

      {crypto && (
        <>
          <h2>Crypto trade</h2>
          <dl className="receipt">
            <div><dt>Side</dt><dd>{crypto.side} {crypto.asset}</dd></div>
            <div><dt>Quantity</dt><dd>{Number(crypto.amount_crypto).toLocaleString('en-US', { maximumFractionDigits: 8 })}</dd></div>
            <div><dt>Rate</dt><dd>{formatNGN(crypto.rate)}</dd></div>
            <div><dt>Value</dt><dd>{formatNGN(crypto.amount_fiat)}</dd></div>
            <div><dt>Fee</dt><dd>{formatNGN(crypto.fee)}</dd></div>
          </dl>
        </>
      )}
      {transfer && (
        <p><Link href="/admin/crypto/transfers">Crypto {transfer.direction}: {transfer.status}</Link></p>
      )}
    </>
  );
}
