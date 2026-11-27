import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate } from '@/lib/format';

export const metadata = { title: 'Activity log' };
const PAGE = 40;

export default async function LogsPage({ searchParams }: { searchParams: Promise<{ action?: string; page?: string }> }) {
  await requireAdmin(['super_admin']);
  const sp = await searchParams;
  const page = Math.max(0, Number(sp.page ?? 0) || 0);
  const d = createAdminClient();
  let q = d.from('admin_logs').select('id, admin_id, action, target_table, target_id, before, after, created_at', { count: 'exact' });
  if (sp.action) q = q.ilike('action', `${sp.action.replace(/[%,()]/g, '')}%`);
  const { data: logs, count } = await q.order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
  const ids = [...new Set((logs ?? []).map((l) => l.admin_id))];
  const { data: names } = ids.length ? await d.from('profiles').select('id, full_name').in('id', ids) : { data: [] as { id: string; full_name: string | null }[] };
  const href = (p: number) => `/admin/logs?${new URLSearchParams({ ...(sp.action ? { action: sp.action } : {}), page: String(p) })}`;

  return (
    <>
      <h1>Activity log</h1>
      <p className="lede">Every admin change is recorded here and cannot be edited or deleted.</p>
      <form className="inline-form" action="/admin/logs">
        <input className="input" name="action" defaultValue={sp.action} placeholder="Filter by action, e.g. wallet, crypto, routing" style={{ minWidth: '18rem' }} />
        <button className="btn btn-sm">Filter</button>
      </form>
      <p className="muted" style={{ marginTop: '0.75rem' }}>{count ?? 0} entries</p>
      <ul className="rows">
        {(logs ?? []).map((l) => (
          <li key={l.id} style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              <p className="rows-title" style={{ textTransform: 'none' }}>{l.action}</p>
              <p className="muted">{names?.find((n) => n.id === l.admin_id)?.full_name || l.admin_id.slice(0, 8)} · {l.target_table} · {l.target_id.length > 24 ? `${l.target_id.slice(0, 24)}…` : l.target_id} · {formatDate(l.created_at)}</p>
              {(l.before || l.after) && <details><summary>Details</summary><pre className="json">{JSON.stringify({ before: l.before, after: l.after }, null, 2)}</pre></details>}
            </div>
          </li>
        ))}
      </ul>
      <div className="actions" style={{ justifyContent: 'flex-start', marginTop: '1rem' }}>
        {page > 0 && <Link className="btn-ghost" href={href(page - 1)}>Newer</Link>}
        {(count ?? 0) > (page + 1) * PAGE && <Link className="btn-ghost" href={href(page + 1)}>Older</Link>}
      </div>
    </>
  );
}
