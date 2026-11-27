import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { DepositForm, WithdrawForm, type TransferAsset } from '@/components/crypto-forms';
import { formatDate } from '@/lib/format';

export const metadata = { title: 'Deposit and withdraw crypto' };

export default async function TransfersPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();
  const [{ data: svc }, { data: assets }, { data: nets }, { data: addrs }, { data: wallets }, { data: transfers }] = await Promise.all([
    admin.from('services').select('is_enabled').eq('code', 'crypto').maybeSingle(),
    admin.from('crypto_assets').select('symbol, name, decimals, deposit_enabled, withdraw_enabled').eq('is_enabled', true).order('sort_order').order('symbol'),
    admin.from('crypto_networks').select('id, asset_symbol, name, min_amount, requires_memo, confirmations').eq('is_enabled', true),
    admin.from('crypto_deposit_addresses').select('network_id, address, memo').eq('is_active', true).order('created_at'),
    supabase.from('wallets').select('currency, balance').eq('user_id', user.id),
    supabase.from('crypto_transfers').select('id, direction, asset, amount, fee, status, admin_note, created_at').order('created_at', { ascending: false }).limit(10),
  ]);

  const build = (filter: (a: { deposit_enabled: boolean; withdraw_enabled: boolean }) => boolean, withAddress: boolean): TransferAsset[] =>
    (assets ?? []).filter(filter).map((a) => ({
      symbol: a.symbol, name: a.name, decimals: a.decimals, depositEnabled: a.deposit_enabled, withdrawEnabled: a.withdraw_enabled,
      balance: Number(wallets?.find((w) => w.currency === a.symbol)?.balance ?? 0),
      networks: (nets ?? []).filter((n) => n.asset_symbol === a.symbol).map((n) => {
        const addr = addrs?.find((x) => x.network_id === n.id);
        return { id: n.id, name: n.name, minAmount: Number(n.min_amount), requiresMemo: n.requires_memo, confirmations: n.confirmations, ...(withAddress ? { address: addr?.address, memo: addr?.memo } : {}) };
      }).filter((n) => !withAddress || n.address),
    })).filter((a) => a.networks.length > 0);

  const dep = build((a) => a.deposit_enabled, true);
  const wd = build((a) => a.withdraw_enabled, false);

  return (
    <>
      <h1>Deposit and withdraw</h1>
      <p className="muted"><Link href="/dashboard/crypto">Back to trading</Link></p>
      {!svc?.is_enabled ? <p className="empty">Crypto is not available right now.</p> : (
        <>
          <h2>Deposit crypto</h2>
          {dep.length ? <DepositForm assets={dep} /> : <p className="empty">Deposits are not available right now.</p>}
          <h2>Withdraw crypto</h2>
          {wd.length ? <WithdrawForm assets={wd} /> : <p className="empty">Withdrawals are not available right now.</p>}
          {(transfers ?? []).length > 0 && (
            <>
              <h2>Recent transfers</h2>
              <ul className="rows">
                {transfers!.map((t) => (
                  <li key={t.id}>
                    <div><p className="rows-title">{t.direction} {t.asset}</p><p className="muted">{formatDate(t.created_at)}{t.admin_note ? ` · ${t.admin_note}` : ''}</p></div>
                    <div className="rows-end"><p>{Number(t.amount).toLocaleString('en-US', { maximumFractionDigits: 8 })} {t.asset}</p><span className={`pill pill-${t.status === 'completed' ? 'success' : t.status === 'rejected' ? 'failed' : 'pending'}`}>{t.status === 'completed' ? 'Completed' : t.status === 'rejected' ? 'Declined' : 'Pending'}</span></div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </>
  );
}
