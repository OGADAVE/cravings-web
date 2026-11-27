import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatDate } from '@/lib/format';
import { Notice } from '../notice';
import { grantRole, revokeRole } from './actions';

export const metadata = { title: 'Team' };
const ROLES: [string, string][] = [
  ['super_admin', 'Super admin: everything'], ['finance', 'Finance: prices, wallet adjustments, orders, crypto transfers, exports'],
  ['support', 'Support: users, suspensions, verification, re-checking orders'], ['viewer', 'Viewer: read only'],
];

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const { user } = await requireAdmin(['super_admin']);
  const sp = await searchParams;
  const d = createAdminClient();
  const { data: roles } = await d.from('admin_roles').select('user_id, role, created_at').order('created_at');
  const ids = (roles ?? []).map((r) => r.user_id);
  const [{ data: names }, { data: emails }] = ids.length
    ? await Promise.all([d.from('profiles').select('id, full_name').in('id', ids), d.rpc('admin_user_emails', { p_ids: ids })])
    : [{ data: [] as { id: string; full_name: string | null }[] }, { data: [] as { id: string; email: string }[] }];

  return (
    <>
      <h1>Team</h1>
      <p className="lede">Admin access is granted here and nowhere else. There is no public admin sign-up.</p>
      <Notice notice={sp.notice} error={sp.error} />
      <ul className="rows">
        {(roles ?? []).map((r) => (
          <li key={r.user_id} className="plan-row">
            <div>
              <p className="rows-title" style={{ textTransform: 'none' }}>{names?.find((n) => n.id === r.user_id)?.full_name || 'No name'}{r.user_id === user.id ? ' (you)' : ''}</p>
              <p className="muted">{(emails as { id: string; email: string }[] | null)?.find((e) => e.id === r.user_id)?.email} · since {formatDate(r.created_at)}</p>
            </div>
            <div className="actions">
              <span className="pill">{r.role.replace('_', ' ')}</span>
              {r.user_id !== user.id && <form action={revokeRole}><input type="hidden" name="id" value={r.user_id} /><button className="btn-ghost">Remove access</button></form>}
            </div>
          </li>
        ))}
      </ul>
      <form action={grantRole} className="panel">
        <h2>Give someone access</h2>
        <p className="muted">They must already have a customer account. Use the same form to change someone&apos;s role.</p>
        <div className="grid">
          <label className="field"><span>Their account email</span><input className="input" type="email" name="email" required /></label>
          <label className="field"><span>Role</span><select className="input" name="role">{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        </div>
        <button className="btn">Save</button>
      </form>
    </>
  );
}
