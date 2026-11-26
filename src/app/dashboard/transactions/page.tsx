import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth';
import { formatDate, formatNGN } from '@/lib/format';

export const metadata = { title: 'Transactions' };

export default async function TransactionsPage() {
  await requireUser();
  const supabase = await createClient();
  const { data: txs } = await supabase.from('transactions')
    .select('id, type, status, amount, currency, reference, created_at')
    .order('created_at', { ascending: false }).limit(50);

  const ids = (txs ?? []).map((t) => t.id);
  const { data: orders } = ids.length ? await supabase.from('vtu_orders').select('id, transaction_id').in('transaction_id', ids) : { data: [] as { id: string; transaction_id: string }[] };
  const receipt = new Map((orders ?? []).map((o) => [o.transaction_id, o.id]));

  return (
    <>
      <h1>History</h1>
      {txs && txs.length > 0 ? (
        <ul className="rows">
          {txs.map((t) => (
            <li key={t.id}>
              <div>
                <p className="rows-title">{t.type.replace(/_/g, ' ')}</p>
                <p className="muted">
                  {formatDate(t.created_at)}{t.reference ? ` · ${t.reference}` : ''}
                  {receipt.get(t.id) && <> · <a href={`/dashboard/orders/${receipt.get(t.id)}`}>Receipt</a></>}
                </p>
              </div>
              <div className="rows-end">
                <p>{t.currency === 'NGN' ? formatNGN(t.amount) : `${t.amount} ${t.currency}`}</p>
                <span className={`pill pill-${t.status}`}>{t.status}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No transactions yet.</p>
      )}
    </>
  );
}
