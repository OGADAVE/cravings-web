import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatNGN, formatDate } from '@/lib/format';
import { toggleService } from './actions';

export const metadata = { title: 'Admin' };

type Stats = {
  users: number; active_30d: number; balances: Record<string, number>; deposits_total: number; deposits_count: number;
  txn_total: number; txn_success: number; txn_failed: number; txn_pending: number; revenue_30d: number; revenue_total: number;
};

export default async function AdminPage() {
  const { role } = await requireAdmin();
  const db = createAdminClient();

  const [{ data: statsRaw }, pendingKyc, pendingDeposits, services, logs, needsReview, plansToReview, cryptoPending, heldWithdrawals] = await Promise.all([
    db.rpc('admin_dashboard_stats'),
    db.from('kyc_submissions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('deposits').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('services').select('code, name, is_enabled').order('sort_order'),
    role === 'super_admin' ? db.from('admin_logs').select('id, action, target_id, created_at').order('created_at', { ascending: false }).limit(6) : Promise.resolve({ data: [] as { id: number; action: string; target_id: string; created_at: string }[] }),
    db.from('vtu_orders').select('id', { count: 'exact', head: true }).eq('status', 'needs_review'),
    db.from('data_plans').select('id', { count: 'exact', head: true }).eq('is_active', false),
    db.from('crypto_transfers').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('bank_withdrawals').select('id', { count: 'exact', head: true }).eq('status', 'needs_review'),
  ]);
  const s = (statsRaw ?? {}) as Partial<Stats>;
  const balances = s.balances ?? {};
  const canEdit = role === 'super_admin';
  const rate = s.txn_total ? Math.round(((s.txn_success ?? 0) / s.txn_total) * 100) : null;

  const attention: [string, number, string][] = [
    ['Purchases held for review', needsReview.count ?? 0, '/admin/orders'],
    ['Bank withdrawals held for review', heldWithdrawals.count ?? 0, '/admin/withdrawals'],
    ['Crypto deposits and withdrawals to process', cryptoPending.count ?? 0, '/admin/crypto/transfers'],
    ['Identity checks waiting', pendingKyc.count ?? 0, '/admin/users?filter=kyc'],
    ['Deposits awaiting confirmation', pendingDeposits.count ?? 0, '/admin/transactions?category=wallet&status=pending'],
    ['Data plans waiting to be priced', plansToReview.count ?? 0, '/admin/pricing'],
  ];

  return (
    <>
      <h1>Overview</h1>

      <h2>Needs attention</h2>
      <ul className="rows">
        {attention.map(([label, n, href]) => (
          <li key={label}><p><Link href={href}>{label}</Link></p><span className={`pill ${n > 0 ? 'pill-pending' : ''}`}>{n}</span></li>
        ))}
      </ul>

      <h2>Customers</h2>
      <dl className="stats">
        <div><dt>Registered users</dt><dd>{s.users ?? 0}</dd></div>
        <div><dt>Active in the last 30 days</dt><dd>{s.active_30d ?? 0}</dd></div>
        <div><dt>Total deposits</dt><dd>{formatNGN(s.deposits_total ?? 0)}</dd></div>
        <div><dt>Successful deposits</dt><dd>{s.deposits_count ?? 0}</dd></div>
      </dl>

      <h2>Money held in wallets</h2>
      <dl className="stats">
        {Object.entries(balances).sort(([a], [b]) => (a === 'NGN' ? -1 : b === 'NGN' ? 1 : a.localeCompare(b))).map(([c, n]) => (
          <div key={c}><dt>{c} owed to customers</dt><dd>{c === 'NGN' ? formatNGN(Number(n)) : Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 })}</dd></div>
        ))}
      </dl>
      <p className="muted">These are what you owe customers. Keep real funds with your providers, exchange and wallets at or above this.</p>

      <h2>Service activity</h2>
      <dl className="stats">
        <div><dt>Service transactions</dt><dd>{s.txn_total ?? 0}</dd></div>
        <div><dt>Successful</dt><dd>{s.txn_success ?? 0}{rate !== null ? ` (${rate}%)` : ''}</dd></div>
        <div><dt>Failed</dt><dd>{s.txn_failed ?? 0}</dd></div>
        <div><dt>Pending</dt><dd>{s.txn_pending ?? 0}</dd></div>
        <div><dt>Revenue, last 30 days</dt><dd>{formatNGN(s.revenue_30d ?? 0)}</dd></div>
        <div><dt>Revenue, all time</dt><dd>{formatNGN(s.revenue_total ?? 0)}</dd></div>
      </dl>
      <p className="muted">Revenue is service margin plus crypto fees. <Link href="/admin/reports">See reports</Link></p>

      <h2>Services</h2>
      <ul className="rows">
        {(services.data ?? []).map((svc) => (
          <li key={svc.code}>
            <div><p className="rows-title">{svc.name}</p><p className="muted">Providers, prices and fees are on the Routing and Pricing pages</p></div>
            {canEdit ? (
              <form action={toggleService} className="rows-end">
                <input type="hidden" name="code" value={svc.code} />
                <input type="hidden" name="enable" value={String(!svc.is_enabled)} />
                <button className={svc.is_enabled ? 'btn-ghost' : 'btn btn-sm'}>{svc.is_enabled ? 'Switch off' : 'Switch on'}</button>
              </form>
            ) : (
              <span className={`pill ${svc.is_enabled ? 'pill-ok' : ''}`}>{svc.is_enabled ? 'On' : 'Off'}</span>
            )}
          </li>
        ))}
      </ul>

      {(logs.data ?? []).length > 0 && (
        <>
          <h2>Recent admin activity</h2>
          <ul className="rows">
            {logs.data!.map((l) => (
              <li key={l.id}><p className="rows-title" style={{ textTransform: 'none' }}>{l.action} <span className="muted">{l.target_id.length > 20 ? `${l.target_id.slice(0, 20)}…` : l.target_id}</span></p><p className="muted">{formatDate(l.created_at)}</p></li>
            ))}
          </ul>
          <p><Link href="/admin/logs">Full activity log</Link></p>
        </>
      )}
    </>
  );
}
