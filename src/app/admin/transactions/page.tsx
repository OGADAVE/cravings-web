import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate, formatNGN } from '@/lib/format';

export const metadata = { title: 'Transactions' };
const PAGE = 40;
const CATEGORIES = ['wallet', 'airtime', 'data', 'electricity', 'betting', 'bulk_sms', 'crypto', 'adjustment'];
const STATUSES = ['pending', 'processing', 'success', 'failed'];

export default async function AdminTransactionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const page = Math.max(0, Number(sp.page ?? 0) || 0);
  const d = createAdminClient();

  const filters = { category: sp.category, status: sp.status, from: sp.from, to: sp.to, q: sp.q };
  let query = d.from('transactions').select('id, user_id, type, status, amount, currency, reference, service_category, provider, created_at', { count: 'exact' });
  if (sp.category) query = query.eq('service_category', sp.category);
  if (sp.status) query = query.eq('status', sp.status);
  if (sp.from) query = query.gte('created_at', new Date(`${sp.from}T00:00:00+01:00`).toISOString());
  if (sp.to) query = query.lt('created_at', new Date(new Date(`${sp.to}T00:00:00+01:00`).getTime() + 86_400_000).toISOString());
  if (sp.q) query = query.ilike('reference', `%${sp.q.replace(/[%,()]/g, '')}%`);
  const { data: txs, count } = await query.order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);

  const ids = [...new Set((txs ?? []).map((t) => t.user_id))];
  const { data: names } = ids.length ? await d.from('profiles').select('id, full_name').in('id', ids) : { data: [] as { id: string; full_name: string | null }[] };
  const qs = (extra: Record<string, string | number>) => new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v) as [string, string][]), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) }).toString();
  const money = (c: string, n: number) => (c === 'NGN' ? formatNGN(n) : `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 })} ${c}`);

  return (
    <>
      <h1>Transactions</h1>
      <form className="grid" action="/admin/transactions">
        <label className="field"><span>Service</span><select className="input" name="category" defaultValue={sp.category ?? ''}><option value="">All</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field"><span>Status</span><select className="input" name="status" defaultValue={sp.status ?? ''}><option value="">All</option>{STATUSES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field"><span>From</span><input className="input" type="date" name="from" defaultValue={sp.from} /></label>
        <label className="field"><span>To</span><input className="input" type="date" name="to" defaultValue={sp.to} /></label>
        <label className="field"><span>Reference</span><input className="input" name="q" defaultValue={sp.q} placeholder="CRV-..." /></label>
        <div className="field"><span>&nbsp;</span><button className="btn btn-sm">Filter</button></div>
      </form>
      <p className="muted" style={{ marginTop: '0.75rem' }}>
        {count ?? 0} transaction{count === 1 ? '' : 's'}
        {(role === 'super_admin' || role === 'finance') && <> · <a href={`/api/admin/export?report=transactions&${qs({})}`}>Download CSV</a></>}
      </p>

      {(txs ?? []).length === 0 ? <p className="empty">Nothing matches.</p> : (
        <ul className="rows">
          {txs!.map((t) => (
            <li key={t.id}>
              <div>
                <p className="rows-title"><Link href={`/admin/transactions/${t.id}`}>{t.type.replace(/_/g, ' ')}</Link></p>
                <p className="muted">{names?.find((n) => n.id === t.user_id)?.full_name || t.user_id.slice(0, 8)} · {formatDate(t.created_at)} · {t.reference ?? 'no reference'}{t.provider ? ` · ${t.provider}` : ''}</p>
              </div>
              <div className="rows-end"><p>{money(t.currency, Number(t.amount))}</p><span className={`pill pill-${t.status}`}>{t.status}</span></div>
            </li>
          ))}
        </ul>
      )}
      <div className="actions" style={{ justifyContent: 'flex-start', marginTop: '1rem' }}>
        {page > 0 && <Link className="btn-ghost" href={`/admin/transactions?${qs({ page: page - 1 })}`}>Previous</Link>}
        {(count ?? 0) > (page + 1) * PAGE && <Link className="btn-ghost" href={`/admin/transactions?${qs({ page: page + 1 })}`}>Next</Link>}
      </div>
    </>
  );
}
