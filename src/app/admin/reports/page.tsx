import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatNGN } from '@/lib/format';
import { parseRange, periodKey } from '@/lib/report-range';

export const metadata = { title: 'Reports' };

type Daily = { day: string; category: string; status: string; txn_count: number; total_amount: number };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string; by?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const { from, to, label, days } = parseRange(sp);
  const by = sp.by === 'week' || sp.by === 'month' ? sp.by : 'day';
  const d = createAdminClient();
  const args = { p_from: from.toISOString(), p_to: to.toISOString() };

  const [{ data: dailyRaw }, { data: services }, { data: deposits }, { data: cryptoFees }] = await Promise.all([
    d.rpc('admin_report_daily', args), d.rpc('admin_report_services', args), d.rpc('admin_report_deposits', args),
    d.from('crypto_orders').select('fee').eq('status', 'completed').gte('created_at', args.p_from).lt('created_at', args.p_to).limit(50_000),
  ]);

  // Wallet funding is reported under Deposits; this table is customer spending and trading.
  const daily = ((dailyRaw ?? []) as Daily[]).filter((r) => r.category !== 'wallet');
  const periods = new Map<string, { count: number; ok: number; okAmount: number; failed: number; pending: number }>();
  const byCategory = new Map<string, { count: number; ok: number; okAmount: number }>();
  for (const r of daily) {
    const key = periodKey(String(r.day), by);
    const p = periods.get(key) ?? { count: 0, ok: 0, okAmount: 0, failed: 0, pending: 0 };
    p.count += Number(r.txn_count);
    if (r.status === 'success') { p.ok += Number(r.txn_count); p.okAmount += Number(r.total_amount); }
    else if (r.status === 'failed') p.failed += Number(r.txn_count);
    else p.pending += Number(r.txn_count);
    periods.set(key, p);
    const c = byCategory.get(r.category) ?? { count: 0, ok: 0, okAmount: 0 };
    c.count += Number(r.txn_count);
    if (r.status === 'success') { c.ok += Number(r.txn_count); c.okAmount += Number(r.total_amount); }
    byCategory.set(r.category, c);
  }

  type Svc = { service: string; provider: string; orders: number; succeeded: number; failed: number; held: number; total: number; margin: number };
  const svc = (services ?? []) as Svc[];
  const serviceMargin = svc.reduce((n, r) => n + Number(r.margin), 0);
  const cryptoFeeTotal = (cryptoFees ?? []).reduce((n, r) => n + Number(r.fee), 0);
  const depRows = (deposits ?? []) as { day: string; status: string; deposits: number; total: number; gateway_fees: number }[];
  const depOk = depRows.filter((r) => r.status === 'success');

  const qs = (extra: Record<string, string>) => new URLSearchParams({ ...(sp.from && sp.to ? { from: sp.from, to: sp.to } : { range: String(days ?? 30) }), by, ...extra }).toString();
  const canExport = role === 'super_admin' || role === 'finance';
  const exp = (report: string) => canExport ? <a href={`/api/admin/export?report=${report}&${qs({})}`}>Download CSV</a> : null;

  return (
    <>
      <h1>Reports</h1>
      <p className="muted">Showing {label}, Lagos time.</p>
      <div className="tabs" role="navigation" aria-label="Range">
        {[7, 30, 90].map((n) => <Link key={n} className="tab" aria-current={days === n ? 'page' : undefined} href={`/admin/reports?range=${n}&by=${by}`}>Last {n} days</Link>)}
      </div>
      <form className="inline-form" action="/admin/reports" style={{ marginTop: '0.75rem' }}>
        <input className="input input-sm" type="date" name="from" defaultValue={sp.from} aria-label="From" style={{ width: '9.5rem' }} />
        <input className="input input-sm" type="date" name="to" defaultValue={sp.to} aria-label="To" style={{ width: '9.5rem' }} />
        <input type="hidden" name="by" value={by} />
        <button className="btn-ghost">Use these dates</button>
      </form>

      <h2>Estimated revenue</h2>
      <dl className="stats">
        <div><dt>Service margin</dt><dd>{formatNGN(serviceMargin)}</dd></div>
        <div><dt>Crypto fees</dt><dd>{formatNGN(cryptoFeeTotal)}</dd></div>
        <div><dt>Total</dt><dd>{formatNGN(serviceMargin + cryptoFeeTotal)}</dd></div>
      </dl>
      <p className="muted">Service margin is what customers paid minus what providers charged, on completed orders. It does not include the spread on crypto trades or Paystack charges on deposits.</p>

      <h2>Transactions</h2>
      <div className="tabs" role="navigation" aria-label="Group by">
        {(['day', 'week', 'month'] as const).map((b) => <Link key={b} className="tab" aria-current={by === b ? 'page' : undefined} href={`/admin/reports?${qs({ by: b })}`}>By {b}</Link>)}
      </div>
      <p className="muted" style={{ marginTop: '0.5rem' }}>{exp('daily')}</p>
      {periods.size === 0 ? <p className="empty">No transactions in this period.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Period</th><th>Transactions</th><th>Successful</th><th>Value of successful</th><th>Failed</th><th>Pending</th></tr></thead>
          <tbody>{[...periods.entries()].map(([k, p]) => (
            <tr key={k}><td>{k}</td><td>{p.count}</td><td>{p.ok}</td><td>{formatNGN(p.okAmount)}</td><td>{p.failed}</td><td>{p.pending}</td></tr>
          ))}</tbody>
        </table></div>
      )}

      <h2>By service</h2>
      {byCategory.size === 0 ? <p className="empty">No data.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Service</th><th>Transactions</th><th>Successful</th><th>Value</th></tr></thead>
          <tbody>{[...byCategory.entries()].map(([k, c]) => <tr key={k}><td style={{ textTransform: 'capitalize' }}>{k.replace('_', ' ')}</td><td>{c.count}</td><td>{c.ok}</td><td>{formatNGN(c.okAmount)}</td></tr>)}</tbody>
        </table></div>
      )}

      <h2>Service performance</h2>
      <p className="muted">{exp('services')}</p>
      {svc.length === 0 ? <p className="empty">No orders.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Service</th><th>Provider</th><th>Orders</th><th>Success rate</th><th>Failed</th><th>Held</th><th>Revenue</th><th>Margin</th></tr></thead>
          <tbody>{svc.map((r) => (
            <tr key={`${r.service}-${r.provider}`}>
              <td style={{ textTransform: 'capitalize' }}>{r.service.replace('_', ' ')}</td><td>{r.provider}</td><td>{r.orders}</td>
              <td>{r.orders ? `${Math.round((Number(r.succeeded) / Number(r.orders)) * 100)}%` : '-'}</td><td>{r.failed}</td><td>{r.held}</td>
              <td>{formatNGN(r.total)}</td><td>{formatNGN(r.margin)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <h2>Deposits</h2>
      <p className="muted">{exp('deposits')}</p>
      <dl className="stats">
        <div><dt>Successful deposits</dt><dd>{depOk.reduce((n, r) => n + Number(r.deposits), 0)}</dd></div>
        <div><dt>Amount funded</dt><dd>{formatNGN(depOk.reduce((n, r) => n + Number(r.total), 0))}</dd></div>
        <div><dt>Paystack charges</dt><dd>{formatNGN(depOk.reduce((n, r) => n + Number(r.gateway_fees), 0))}</dd></div>
      </dl>
      {depRows.length > 0 && (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Day</th><th>Status</th><th>Deposits</th><th>Amount</th></tr></thead>
          <tbody>{depRows.slice(0, 60).map((r, i) => <tr key={i}><td>{String(r.day)}</td><td>{r.status}</td><td>{r.deposits}</td><td>{formatNGN(r.total)}</td></tr>)}</tbody>
        </table></div>
      )}
    </>
  );
}
