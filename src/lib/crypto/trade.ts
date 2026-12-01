import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { CryptoError } from './errors';
import { requirePin, securitySettings } from '@/lib/pin';
import { unitPrices, type AssetRow } from './pricing';

const r2 = (n: number) => Math.round(n * 100) / 100;
const floorTo = (n: number, d: number) => Math.floor(n * 10 ** d) / 10 ** d;
const QUOTE_TTL_MS = 60_000;

type FeeRow = { network_id: string | null; fee_type: 'percent' | 'flat'; fee_value: number; min_fee: number | null; max_fee: number | null };

/** Fee on a base amount. Network-specific fee wins over the asset-wide one. */
export function applyFee(rows: FeeRow[], base: number, networkId?: string | null): number {
  const row = rows.find((f) => networkId && f.network_id === networkId) ?? rows.find((f) => f.network_id === null);
  if (!row) return 0;
  let fee = row.fee_type === 'percent' ? (base * Number(row.fee_value)) / 100 : Number(row.fee_value);
  if (row.min_fee !== null) fee = Math.max(fee, Number(row.min_fee));
  if (row.max_fee !== null) fee = Math.min(fee, Number(row.max_fee));
  return fee;
}

export async function loadFees(asset: string, side: 'buy' | 'sell' | 'withdrawal'): Promise<FeeRow[]> {
  const { data } = await createAdminClient().from('crypto_fees').select('network_id, fee_type, fee_value, min_fee, max_fee')
    .eq('asset_symbol', asset).eq('side', side).eq('is_active', true);
  return (data ?? []) as FeeRow[];
}

/** Common gate: service on, account active, KYC level met. Returns the user's KYC tier. */
export async function assertCanTrade(userId: string) {
  const d = createAdminClient();
  const [{ data: svc }, { data: profile }] = await Promise.all([
    d.from('services').select('is_enabled, min_kyc_tier').eq('code', 'crypto').maybeSingle(),
    d.from('profiles').select('is_suspended, kyc_tier').eq('id', userId).maybeSingle(),
  ]);
  if (!svc?.is_enabled) throw new CryptoError('Crypto is not available right now.', 503);
  if (!profile) throw new CryptoError('Account not found.', 404);
  if (profile.is_suspended) throw new CryptoError('This account is suspended. Contact support.', 403);
  if (profile.kyc_tier < Number(svc.min_kyc_tier ?? 0)) throw new CryptoError(`Crypto needs identity verification level ${svc.min_kyc_tier}. Complete identity verification under Profile first.`, 403);
}

export async function loadAsset(symbol: string): Promise<AssetRow> {
  const { data } = await createAdminClient().from('crypto_assets').select('*').eq('symbol', symbol).maybeSingle();
  if (!data || !data.is_enabled) throw new CryptoError('That cryptocurrency is not available.', 404);
  return data as AssetRow;
}

export type QuoteView = { id: string; asset: string; side: 'buy' | 'sell'; amountCrypto: number; amountNgn: number; feeNgn: number; totalNgn: number; rate: number; expiresAt: string };

/**
 * Price a trade and lock it for 60 seconds. The customer enters the trade VALUE either in NGN or in crypto;
 * the fee is shown on top (buy) or taken off (sell). The browser never supplies a price.
 */
export async function createQuote(userId: string, input: { asset: string; side: 'buy' | 'sell'; mode: 'ngn' | 'crypto'; amount: number }): Promise<QuoteView> {
  await assertCanTrade(userId);
  const d = createAdminClient();
  const asset = await loadAsset(input.asset);
  if (input.side === 'buy' ? !asset.buy_enabled : !asset.sell_enabled) throw new CryptoError(`${input.side === 'buy' ? 'Buying' : 'Selling'} ${asset.symbol} is paused right now.`, 503);
  if (!(input.amount > 0) || !Number.isFinite(input.amount)) throw new CryptoError('Enter an amount.');

  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await d.from('crypto_quotes').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since);
  if ((count ?? 0) >= 20) throw new CryptoError('Too many price checks. Wait a minute and try again.', 429);

  const prices = await unitPrices(asset);
  const rate = input.side === 'buy' ? prices.buy : prices.sell;
  let amountCrypto: number; let amountNgn: number;
  if (input.mode === 'crypto') {
    amountCrypto = floorTo(input.amount, asset.decimals);
    amountNgn = r2(amountCrypto * rate);
  } else {
    amountNgn = r2(input.amount);
    amountCrypto = floorTo(amountNgn / rate, asset.decimals);
  }
  if (!(amountCrypto > 0) || !(amountNgn > 0)) throw new CryptoError('That amount is too small.');
  if (asset.min_order_ngn !== null && amountNgn < Number(asset.min_order_ngn)) throw new CryptoError(`The smallest trade is ₦${Number(asset.min_order_ngn).toLocaleString()}.`);
  if (asset.max_order_ngn !== null && amountNgn > Number(asset.max_order_ngn)) throw new CryptoError(`The largest trade is ₦${Number(asset.max_order_ngn).toLocaleString()}.`);

  const feeNgn = r2(applyFee(await loadFees(asset.symbol, input.side), amountNgn));
  const totalNgn = r2(input.side === 'buy' ? amountNgn + feeNgn : amountNgn - feeNgn);
  if (!(totalNgn > 0)) throw new CryptoError('That amount is too small after fees.');

  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS).toISOString();
  const { data, error } = await d.from('crypto_quotes').insert({
    user_id: userId, asset: asset.symbol, side: input.side, amount_crypto: amountCrypto, amount_ngn: amountNgn,
    fee_ngn: feeNgn, total_ngn: totalNgn, rate, expires_at: expiresAt,
  }).select('id').single();
  if (error || !data) throw new Error('Could not create quote');
  return { id: data.id, asset: asset.symbol, side: input.side, amountCrypto, amountNgn, feeNgn, totalNgn, rate, expiresAt };
}

export async function confirmQuote(userId: string, quoteId: string, pin?: string | null): Promise<string> {
  await assertCanTrade(userId);
  if ((await securitySettings()).tradesNeedPin) await requirePin(userId, pin);
  const d = createAdminClient();
  const { data: q } = await d.from('crypto_quotes').select('asset, side').eq('id', quoteId).eq('user_id', userId).maybeSingle();
  if (!q) throw new CryptoError('Quote not found. Get a new price.', 404);
  const asset = await loadAsset(q.asset);
  if (q.side === 'buy' ? !asset.buy_enabled : !asset.sell_enabled) throw new CryptoError('This trade is paused right now.', 503);

  const { data, error } = await d.rpc('execute_crypto_swap', { p_user: userId, p_quote: quoteId });
  if (error) {
    if (/expired/i.test(error.message)) throw new CryptoError('The price expired. Get a new price.', 409);
    if (/insufficient/i.test(error.message)) throw new CryptoError(q.side === 'buy' ? 'Your naira balance is too low.' : `Your ${q.asset} balance is too low.`, 402);
    throw new Error(error.message);
  }
  await d.from('notifications').insert({ user_id: userId, type: 'crypto', title: `${q.side === 'buy' ? 'Bought' : 'Sold'} ${q.asset}`, body: 'Your trade is complete. See History for the receipt.' });
  return data as string;
}
