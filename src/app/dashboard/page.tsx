import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatNGN, formatDate } from '@/lib/format';

export const metadata = { title: 'Home' };

const ROUTES: Record<string, string> = {
  airtime: '/dashboard/airtime', data: '/dashboard/data', electricity: '/dashboard/electricity',
  betting: '/dashboard/betting', bulk_sms: '/dashboard/sms',
};

const SERVICE_COPY: Record<string, string> = {
  airtime: 'Top up any network',
  data: 'Data bundles',
  bulk_sms: 'Message many people at once',
  electricity: 'Pay your meter',
  betting: 'Fund your betting account',
  crypto: 'Buy and sell',
};

export default async function DashboardPage() {
  const user = await requireUser();
  const supabase = await createClient();

  const [{ data: profile }, { data: wallets }, { data: txs }, { data: services }] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    supabase.from('wallets').select('currency, balance').eq('user_id', user.id),
    supabase.from('transactions').select('id, type, status, amount, currency, created_at')
      .order('created_at', { ascending: false }).limit(5),
    createAdminClient().from('services').select('code, name, is_enabled').order('sort_order'),
  ]);

  const ngn = Number(wallets?.find((w) => w.currency === 'NGN')?.balance ?? 0);
  const firstName = profile?.full_name?.split(' ')[0];

  return (
    <>
      <h1>{firstName ? `Hi, ${firstName}` : 'Welcome'}</h1>

      <section className="balance" aria-label="Wallet balance">
        <div className="balance-ring" aria-hidden="true" />
        <p className="balance-label">Naira wallet</p>
        <p className="balance-amount">{formatNGN(ngn)}</p>
        <Link className="btn btn-sm" href="/dashboard/wallet">Add money</Link>
      </section>

      <h2>Services</h2>
      <ul className="services">
        {(services ?? []).map((s) => (
          <li key={s.code}>
            <span className="services-name">
              {s.is_enabled && s.code in ROUTES ? <Link href={ROUTES[s.code]}>{s.name}</Link> : s.name}
            </span>
            <span className="services-note">{SERVICE_COPY[s.code]}</span>
            <span className={`pill ${s.is_enabled ? 'pill-ok' : ''}`}>{s.is_enabled ? 'Open' : 'Coming soon'}</span>
          </li>
        ))}
      </ul>

      <h2>Recent activity</h2>
      {txs && txs.length > 0 ? (
        <ul className="rows">
          {txs.map((t) => (
            <li key={t.id}>
              <div>
                <p className="rows-title">{t.type.replace(/_/g, ' ')}</p>
                <p className="muted">{formatDate(t.created_at)}</p>
              </div>
              <div className="rows-end">
                <p>{formatNGN(t.amount)}</p>
                <span className={`pill pill-${t.status}`}>{t.status}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">Nothing yet. <Link href="/dashboard/wallet">Add money</Link> to get started.</p>
      )}
    </>
  );
}
