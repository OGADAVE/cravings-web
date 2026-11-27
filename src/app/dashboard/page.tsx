import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { BalanceCard } from '@/components/balance-card';
import { Icon } from '@/components/icons';
import { SERVICE_LINKS } from '@/lib/services-nav';
import { formatDate, formatNGN } from '@/lib/format';

export const metadata = { title: 'Dashboard' };

export default async function DashboardPage() {
  const user = await requireUser();
  const supabase = await createClient();

  const [{ data: profile }, { data: wallets }, { data: txs }, { data: services }] = await Promise.all([
    supabase.from('profiles').select('full_name, kyc_tier').eq('id', user.id).maybeSingle(),
    supabase.from('wallets').select('currency, balance').eq('user_id', user.id),
    supabase.from('transactions').select('id, type, status, amount, currency, created_at')
      .order('created_at', { ascending: false }).limit(6),
    createAdminClient().from('services').select('code, is_enabled'),
  ]);

  const open = new Set((services ?? []).filter((s) => s.is_enabled).map((s) => s.code));
  const name = profile?.full_name?.trim();
  const list = (wallets ?? [])
    .map((w) => ({ currency: w.currency as string, balance: Number(w.balance) }))
    .sort((a, b) => (a.currency === 'NGN' ? -1 : b.currency === 'NGN' ? 1 : a.currency.localeCompare(b.currency)));

  return (
    <>
      <div className="dash-head">
        <h1>{name ? `Welcome, ${name}` : 'Welcome'}</h1>
        <Link href="/dashboard/verification" className="tier">Tier {profile?.kyc_tier ?? 0}</Link>
      </div>

      <div className="dash-grid">
        <BalanceCard wallets={list} />
        <section className="panel-soft" aria-label="Services">
          <div className="tile-grid">
            {SERVICE_LINKS.map((s) => open.has(s.code) ? (
              <Link key={s.code} href={s.href} className="tile">
                <span className="tile-icon"><Icon name={s.icon} /></span>{s.label}
              </Link>
            ) : (
              <span key={s.code} className="tile tile-off" aria-disabled="true">
                <span className="tile-icon"><Icon name={s.icon} /></span>{s.label}<span className="tile-soon">Coming soon</span>
              </span>
            ))}
          </div>
        </section>
      </div>

      <h2>Recent transactions</h2>
      <section className="panel-soft">
        {txs && txs.length > 0 ? (
          <ul className="rows flush">
            {txs.map((t) => (
              <li key={t.id}>
                <div>
                  <p className="rows-title">{t.type.replace(/_/g, ' ')}</p>
                  <p className="muted">{formatDate(t.created_at)}</p>
                </div>
                <div className="rows-end">
                  <p>{t.currency === 'NGN' ? formatNGN(t.amount) : `${Number(t.amount).toLocaleString('en-US', { maximumFractionDigits: 8 })} ${t.currency}`}</p>
                  <span className={`pill pill-${t.status}`}>{t.status}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty-panel">
            <strong>No transactions yet</strong>
            <span className="muted">Your transaction history will appear here</span>
          </div>
        )}
        {txs && txs.length > 0 && <p className="panel-foot"><Link href="/dashboard/transactions">See all transactions</Link></p>}
      </section>
    </>
  );
}
