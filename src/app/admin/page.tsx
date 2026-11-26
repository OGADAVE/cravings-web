import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatNGN, formatDate } from '@/lib/format';
import { toggleService } from './actions';

export const metadata = { title: 'Admin' };

export default async function AdminPage() {
  const { role } = await requireAdmin();
  const db = createAdminClient();

  const [users, pendingKyc, pendingDeposits, services, logs, needsReview, plansToReview] = await Promise.all([
    db.from('profiles').select('id', { count: 'exact', head: true }),
    db.from('kyc_submissions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('deposits').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('services').select('code, name, is_enabled, margin_type, margin_value').order('sort_order'),
    db.from('admin_logs').select('id, action, target_id, created_at').order('created_at', { ascending: false }).limit(8),
    db.from('vtu_orders').select('id', { count: 'exact', head: true }).eq('status', 'needs_review'),
    db.from('data_plans').select('id', { count: 'exact', head: true }).eq('is_active', false),
  ]);

  const canEdit = role === 'super_admin';

  return (
    <>
      <h1>Overview</h1>
      <dl className="stats">
        <div><dt>Users</dt><dd>{users.count ?? 0}</dd></div>
        <div><dt>KYC waiting for review</dt><dd>{pendingKyc.count ?? 0}</dd></div>
        <div><dt>Deposits awaiting confirmation</dt><dd>{pendingDeposits.count ?? 0}</dd></div>
        <div><dt>Purchases held for review</dt><dd>{needsReview.count ?? 0}</dd></div>
        <div><dt>Data plans waiting to be priced and switched on</dt><dd>{plansToReview.count ?? 0}</dd></div>
      </dl>

      <h2>Services</h2>
      <ul className="rows">
        {(services.data ?? []).map((s) => (
          <li key={s.code}>
            <div>
              <p className="rows-title">{s.name}</p>
              <p className="muted">
                Manage on the Routing page
              </p>
            </div>
            {canEdit ? (
              <form action={toggleService} className="rows-end">
                <input type="hidden" name="code" value={s.code} />
                <input type="hidden" name="enable" value={String(!s.is_enabled)} />
                <button className={s.is_enabled ? 'btn-ghost' : 'btn btn-sm'}>
                  {s.is_enabled ? 'Switch off' : 'Switch on'}
                </button>
              </form>
            ) : (
              <span className={`pill ${s.is_enabled ? 'pill-ok' : ''}`}>{s.is_enabled ? 'On' : 'Off'}</span>
            )}
          </li>
        ))}
      </ul>

      <h2>Recent admin activity</h2>
      {(logs.data ?? []).length ? (
        <ul className="rows">
          {logs.data!.map((l) => (
            <li key={l.id}>
              <p className="rows-title">{l.action} <span className="muted">{l.target_id}</span></p>
              <p className="muted">{formatDate(l.created_at)}</p>
            </li>
          ))}
        </ul>
      ) : <p className="empty">No admin actions logged yet.</p>}
    </>
  );
}
