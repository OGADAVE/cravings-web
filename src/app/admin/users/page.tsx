import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate } from '@/lib/format';

export const metadata = { title: 'Users' };
const PAGE = 30;

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; filter?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const q = (sp.q ?? '').trim();
  const page = Math.max(0, Number(sp.page ?? 0) || 0);
  const d = createAdminClient();

  let query = d.from('profiles').select('id, full_name, phone, referral_code, kyc_tier, kyc_status, is_suspended, is_admin, created_at', { count: 'exact' });
  if (sp.filter === 'suspended') query = query.eq('is_suspended', true);
  if (sp.filter === 'kyc') query = query.eq('kyc_status', 'pending');
  if (q.includes('@')) {
    const { data: id } = await d.rpc('admin_find_user_by_email', { p_email: q });
    query = query.eq('id', (id as string | null) ?? '00000000-0000-0000-0000-000000000000');
  } else if (q) {
    const safe = q.replace(/[%,()]/g, ' ');
    query = query.or(`full_name.ilike.%${safe}%,phone.ilike.%${safe}%,referral_code.ilike.%${safe}%`);
  }
  const { data: users, count } = await query.order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);

  const ids = (users ?? []).map((u) => u.id);
  const { data: emails } = ids.length ? await d.rpc('admin_user_emails', { p_ids: ids }) : { data: [] as { id: string; email: string }[] };
  const email = (id: string) => (emails as { id: string; email: string }[] | null)?.find((e) => e.id === id)?.email ?? '';
  const link = (extra: Record<string, string | number>) => `/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), ...(sp.filter ? { filter: sp.filter } : {}), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) }).toString()}`;

  return (
    <>
      <h1>Users</h1>
      <form className="inline-form" action="/admin/users">
        <input className="input" name="q" defaultValue={q} placeholder="Search name, phone, email or referral code" style={{ minWidth: '18rem' }} />
        <button className="btn btn-sm">Search</button>
      </form>
      <div className="tabs" role="navigation" aria-label="Filter">
        <Link className="tab" aria-current={!sp.filter ? 'page' : undefined} href="/admin/users">All</Link>
        <Link className="tab" aria-current={sp.filter === 'suspended' ? 'page' : undefined} href="/admin/users?filter=suspended">Suspended</Link>
        <Link className="tab" aria-current={sp.filter === 'kyc' ? 'page' : undefined} href="/admin/users?filter=kyc">Verification waiting</Link>
      </div>
      <p className="muted" style={{ marginTop: '0.75rem' }}>{count ?? 0} account{count === 1 ? '' : 's'}</p>

      {(users ?? []).length === 0 ? <p className="empty">No accounts found.</p> : (
        <ul className="rows">
          {users!.map((u) => (
            <li key={u.id}>
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}><Link href={`/admin/users/${u.id}`}>{u.full_name || 'No name'}</Link> {u.is_admin && <span className="pill">admin</span>}</p>
                <p className="muted">{email(u.id)} · {u.phone ?? 'no phone'} · joined {formatDate(u.created_at)}</p>
              </div>
              <div className="rows-end">
                <span className="muted">Level {u.kyc_tier}</span>
                {u.is_suspended ? <span className="pill pill-failed">Suspended</span> : u.kyc_status === 'pending' ? <span className="pill pill-pending">Verification waiting</span> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="actions" style={{ justifyContent: 'flex-start', marginTop: '1rem' }}>
        {page > 0 && <Link className="btn-ghost" href={link({ page: page - 1 })}>Previous</Link>}
        {(count ?? 0) > (page + 1) * PAGE && <Link className="btn-ghost" href={link({ page: page + 1 })}>Next</Link>}
      </div>
    </>
  );
}
