import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { unitPrices, type AssetRow } from '@/lib/crypto/pricing';
import { TradeForm, type TradeAsset } from '@/components/crypto-forms';
import { formatDate, formatNGN } from '@/lib/format';

export const metadata = { title: 'Crypto' };

export default async function CryptoPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();
  const [{ data: svc }, { data: assets }, { data: wallets }, { data: orders }] = await Promise.all([
    admin.from('services').select('is_enabled').eq('code', 'crypto').maybeSingle(),
    admin.from('crypto_assets').select('*').eq('is_enabled', true).order('sort_order').order('symbol'),
    supabase.from('wallets').select('currency, balance').eq('user_id', user.id),
    supabase.from('crypto_orders').select('id, side, asset, amount_crypto, amount_fiat, fee, created_at, status').order('created_at', { ascending: false }).limit(10),
  ]);

  const bal = (c: string) => Number(wallets?.find((w) => w.currency === c)?.balance ?? 0);
  const rows: TradeAsset[] = await Promise.all((assets ?? []).map(async (a) => {
    let buyPrice: number | null = null; let sellPrice: number | null = null;
    try { const p = await unitPrices(a as AssetRow); buyPrice = p.buy; sellPrice = p.sell; } catch { /* shown as unavailable */ }
    return { symbol: a.symbol, name: a.name, decimals: a.decimals, buyPrice, sellPrice, balance: bal(a.symbol), canBuy: a.buy_enabled && buyPrice !== null, canSell: a.sell_enabled && sellPrice !== null };
  }));

  return (
    <>
      <h1>Crypto</h1>
      {!svc?.is_enabled || rows.length === 0 ? (
        <p className="empty">Crypto is not available right now. Please check back soon.</p>
      ) : (
        <>
          <p className="muted">Trades use your wallet. Prices are held for 60 seconds once you ask for them. <Link href="/dashboard/crypto/transfers">Deposit or withdraw crypto</Link></p>
          <TradeForm assets={rows} ngnBalance={bal('NGN')} />

          <h2>Your crypto balances</h2>
          <ul className="rows">
            {rows.map((r) => (
              <li key={r.symbol}><p className="rows-title">{r.symbol}</p><p>{r.balance.toLocaleString('en-US', { maximumFractionDigits: 8 })}</p></li>
            ))}
          </ul>

          {(orders ?? []).length > 0 && (
            <>
              <h2>Recent trades</h2>
              <ul className="rows">
                {orders!.map((o) => (
                  <li key={o.id}>
                    <div><p className="rows-title">{o.side} {o.asset}</p><p className="muted">{formatDate(o.created_at)}</p></div>
                    <div className="rows-end"><p>{Number(o.amount_crypto).toLocaleString('en-US', { maximumFractionDigits: 8 })} {o.asset}</p><p className="muted">{formatNGN(o.amount_fiat)}</p></div>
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
