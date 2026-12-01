import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatNGN, formatDate } from '@/lib/format';
import { toggleService } from './actions';

export const metadata = { title: 'Overview' };

type Stats = {
  users: number; active_30d: number; balances: Record<string, number>; deposits_total: number; deposits_count: number;
  txn_total: number; txn_success: number; txn_failed: number; txn_pending: number; revenue_30d: number; revenue_total: number;
};

function Stat({ label, value, sub, href, alert }: { label: string; value: React.ReactNode; sub?: string; href?: string; alert?: boolean }) {
  const body = (<><span className="stat-label">{label}</span><span className="stat-value">{value}</span>{sub && <span className="stat-sub">{sub}</span>}</>);
  return href
    ? <Link href={href} className={`stat-card${alert ? ' alert' : ''}`}>{body}</Link>
    : <div className={`stat-card${alert ? ' alert' : ''}`}>{body}</div>;
}

export default async function AdminPage() {
  const { role } = await requireAdmin();
  const db = createAdminClient();
  const head = (t: string, f: (q: any) => any) => f(db.from(t).select('id', { count: 'exact', head: true }));

  const [{ data: balRow }, { data: troubled }] = await Promise.all([
    db.from('app_settings').select('value').eq('key', 'balances').maybeSingle(),
    db.from('providers').select('code, name, last_error, last_error_at, health_status').not('last_error', 'is', null).gte('last_error_at', new Date(Date.now() - 86_400_000).toISOString()),
  ]);
  const balances2 = (balRow?.value ?? {}) as { at?: string; items?: { key: string; label: string; amount: number | null; low: boolean; threshold: number | null }[] };

  const [{ data: statsRaw }, pendingKyc, pendingDeposits, services, logs, needsReview, plansToReview, cryptoPending, heldWithdrawals] = await Promise.all([
    db.rpc('admin_dashboard_stats'),
    head('kyc_submissions', (q) => q.eq('status', 'pending')),
    head('deposits', (q) => q.eq('status', 'pending')),
    db.from('services').select('code, name, is_enabled').order('sort_order'),
    role === 'super_admin' ? db.from('admin_logs').select('id, action, target_id, created_at').order('created_at', { ascending: false }).limit(6) : Promise.resolve({ data: [] as { id: number; action: string; target_id: string; created_at: string }[] }),
    head('vtu_orders', (q) => q.eq('status', 'needs_review')),
    head('data_plans', (q) => q.eq('is_active', false)),
    head('crypto_transfers', (q) => q.eq('status', 'pending')),
    head('bank_withdrawals', (q) => q.eq('status', 'needs_review')),
  ]);
  const s = (statsRaw ?? {}) as Partial<Stats>;
  const balances = Object.entries(s.balances ?? {}).sort(([a], [b]) => (a === 'NGN' ? -1 : b === 'NGN' ? 1 : a.localeCompare(b)));
  const rate = s.txn_total ? Math.round(((s.txn_success ?? 0) / s.txn_total) * 100) : null;
  const canEdit = role === 'super_admin';

  const attention: [string, number, string, string][] = [
    ['Purchases held for review', needsReview.count ?? 0, '/admin/orders', 'Review'],
    ['Bank withdrawals held', heldWithdrawals.count ?? 0, '/admin/withdrawals', 'Review'],
    ['Crypto transfers to process', cryptoPending.count ?? 0, '/admin/crypto/transfers', 'Process'],
    ['Identity checks waiting', pendingKyc.count ?? 0, '/admin/users?filter=kyc', 'Review'],
    ['Deposits awaiting confirmation', pendingDeposits.count ?? 0, '/admin/transactions?category=wallet&status=pending', 'Look'],
    ['Data plans to price', plansToReview.count ?? 0, '/admin/pricing', 'Price'],
    ['Provider problems (24h)', troubled?.length ?? 0, '/admin/routing', 'Look'],
  ];

  return (
    <>
      <h1>Overview</h1>
      <p className="lede">How the business is doing right now, and what needs you.</p>

      <h2>Needs attention</h2>
      <div className="card-grid">
        {attention.map(([label, n, href, verb]) => (
          <Stat key={label} label={label} value={n} href={href} alert={n > 0} sub={n > 0 ? `${verb} now` : 'All clear'} />
        ))}
      </div>

      {(balances2.items ?? []).length > 0 && (
        <>
          <h2>Balances we can see</h2>
          <div className="card-grid">
            {balances2.items!.map((b) => (
              <Stat key={b.key} label={b.label} value={b.amount === null ? 'Unavailable' : formatNGN(b.amount)} alert={b.low}
                sub={b.low ? `Low: top up now (alert level ${formatNGN(b.threshold ?? 0)})` : b.threshold ? `Alert below ${formatNGN(b.threshold)}` : 'No alert level set'} href="/admin/safety" />
            ))}
          </div>
          {balances2.at && <p className="muted">Updated {formatDate(balances2.at)}. Providers without a readable balance are not listed: check their dashboards.</p>}
        </>
      )}

      {(troubled ?? []).length > 0 && (
        <>
          <h2>Provider problems</h2>
          <section className="card">
            <ul className="rows flush">
              {troubled!.map((p) => (
                <li key={p.code} style={{ alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <p className="rows-title" style={{ textTransform: 'none' }}>{p.name}</p>
                    <p className="muted">{p.last_error}</p>
                  </div>
                  <span className="muted" style={{ whiteSpace: 'nowrap' }}>{formatDate(p.last_error_at!)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <h2>Customers</h2>
      <div className="card-grid">
        <Stat label="Registered users" value={(s.users ?? 0).toLocaleString()} />
        <Stat label="Active in the last 30 days" value={(s.active_30d ?? 0).toLocaleString()} />
        <Stat label="Successful deposits" value={(s.deposits_count ?? 0).toLocaleString()} />
        <Stat label="Total deposited" value={formatNGN(s.deposits_total ?? 0)} />
      </div>

      <h2>Money held for customers</h2>
      <div className="card-grid">
        {balances.length === 0 && <Stat label="Wallets" value="No balances yet" />}
        {balances.map(([c, n]) => (
          <Stat key={c} label={c === 'NGN' ? 'Naira' : c === 'REFERRAL' ? 'Referral earnings' : c}
            value={c === 'NGN' || c === 'REFERRAL' ? formatNGN(Number(n)) : Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 })} sub="Owed to customers" />
        ))}
      </div>
      <p className="muted">Keep real funds with your providers, exchange and wallets at or above these figures.</p>

      <h2>Service activity</h2>
      <div className="card-grid">
        <Stat label="Service transactions" value={(s.txn_total ?? 0).toLocaleString()} href="/admin/transactions" />
        <Stat label="Successful" value={(s.txn_success ?? 0).toLocaleString()} sub={rate !== null ? `${rate}% success rate` : undefined} />
        <Stat label="Failed" value={(s.txn_failed ?? 0).toLocaleString()} href="/admin/transactions?status=failed" />
        <Stat label="Pending" value={(s.txn_pending ?? 0).toLocaleString()} href="/admin/transactions?status=pending" />
      </div>

      <h2>Revenue</h2>
      <div className="card-grid">
        <Stat label="Last 30 days" value={formatNGN(s.revenue_30d ?? 0)} sub="Service margin plus crypto fees" href="/admin/reports" />
        <Stat label="All time" value={formatNGN(s.revenue_total ?? 0)} href="/admin/reports" />
      </div>

      <div className="two-col">
        <section className="card">
          <h2>Services</h2>
          <ul className="rows flush">
            {(services.data ?? []).map((svc) => (
              <li key={svc.code}>
                <p className="rows-title">{svc.name}</p>
                {canEdit ? (
                  <form action={toggleService}>
                    <input type="hidden" name="code" value={svc.code} />
                    <input type="hidden" name="enable" value={String(!svc.is_enabled)} />
                    <button className={svc.is_enabled ? 'btn-ghost' : 'btn btn-sm'}>{svc.is_enabled ? 'Switch off' : 'Switch on'}</button>
                  </form>
                ) : <span className={`pill ${svc.is_enabled ? 'pill-ok' : ''}`}>{svc.is_enabled ? 'On' : 'Off'}</span>}
              </li>
            ))}
          </ul>
          <p className="muted" style={{ marginTop: '0.75rem' }}>Providers, prices and fees are under <Link href="/admin/routing">Routing</Link> and <Link href="/admin/pricing">Pricing</Link>.</p>
        </section>

        {(logs.data ?? []).length > 0 && (
          <section className="card">
            <h2>Recent admin activity</h2>
            <ul className="rows flush">
              {logs.data!.map((l) => (
                <li key={l.id}>
                  <div style={{ minWidth: 0 }}>
                    <p className="rows-title" style={{ textTransform: 'none' }}>{l.action}</p>
                    <p className="muted">{formatDate(l.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p style={{ marginTop: '0.75rem' }}><Link href="/admin/logs">Full activity log</Link></p>
          </section>
        )}
      </div>
    </>
  );
}
