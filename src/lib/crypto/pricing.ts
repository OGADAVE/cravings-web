import 'server-only';
import { http } from '@/lib/purchases/http';
import { createAdminClient } from '@/lib/supabase/admin';
import { CryptoError } from './errors';

export type AssetRow = {
  symbol: string; name: string; decimals: number; is_enabled: boolean; buy_enabled: boolean; sell_enabled: boolean;
  deposit_enabled: boolean; withdraw_enabled: boolean; pricing_mode: 'market' | 'manual'; ref_symbol: string | null;
  manual_usd_price: number | null; buy_rate_ngn: number | null; sell_rate_ngn: number | null;
  buy_margin_percent: number; sell_margin_percent: number; min_order_ngn: number | null; max_order_ngn: number | null;
};

const unavailable = () => new CryptoError('Crypto prices are unavailable right now. Please try again shortly.', 503);
const cache = new Map<string, { price: number; at: number }>();

/**
 * Reference price in USD(T). An admin-entered manual price wins. Otherwise Bybit's public spot ticker is used
 * (no account needed). If the feed cannot be read and the last good price is older than a minute we refuse to
 * quote: a stale price is a free option for whoever notices it.
 */
export async function referenceUsd(a: Pick<AssetRow, 'symbol' | 'ref_symbol' | 'manual_usd_price'>): Promise<number> {
  if (a.manual_usd_price && Number(a.manual_usd_price) > 0) return Number(a.manual_usd_price);
  if (!a.ref_symbol) throw unavailable();
  const hit = cache.get(a.ref_symbol);
  if (hit && Date.now() - hit.at < 15_000) return hit.price;

  const r = await http(`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${encodeURIComponent(a.ref_symbol)}`, {}, 5000);
  const price = r.kind === 'response' && r.status === 200 && r.json?.retCode === 0 ? Number(r.json?.result?.list?.[0]?.lastPrice) : NaN;
  if (Number.isFinite(price) && price > 0) {
    cache.set(a.ref_symbol, { price, at: Date.now() });
    return price;
  }
  if (hit && Date.now() - hit.at < 60_000) return hit.price;
  throw unavailable();
}

/** NGN per unit the customer pays when buying and receives when selling. */
export async function unitPrices(asset: AssetRow): Promise<{ buy: number; sell: number }> {
  let buy: number; let sell: number;
  if (asset.pricing_mode === 'manual') {
    buy = Number(asset.buy_rate_ngn); sell = Number(asset.sell_rate_ngn);
  } else {
    const { data: base } = await createAdminClient().from('crypto_assets').select('pricing_mode, buy_rate_ngn, sell_rate_ngn').eq('symbol', 'USDT').maybeSingle();
    if (!base || base.pricing_mode !== 'manual' || !base.buy_rate_ngn || !base.sell_rate_ngn) throw unavailable();
    const usd = await referenceUsd(asset);
    buy = usd * Number(base.buy_rate_ngn) * (1 + Number(asset.buy_margin_percent) / 100);
    sell = usd * Number(base.sell_rate_ngn) * (1 - Number(asset.sell_margin_percent) / 100);
  }
  // A sell price at or above the buy price would let anyone loop buy/sell for free money.
  if (!(buy > 0) || !(sell > 0) || sell >= buy) throw unavailable();
  return { buy, sell };
}
