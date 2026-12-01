import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { CryptoError } from './errors';
import { requirePin } from '@/lib/pin';
import { applyFee, assertCanTrade, loadAsset, loadFees } from './trade';

async function loadNetwork(assetSymbol: string, networkId: string) {
  const { data } = await createAdminClient().from('crypto_networks').select('*').eq('id', networkId).eq('asset_symbol', assetSymbol).maybeSingle();
  if (!data || !data.is_enabled) throw new CryptoError('That network is not available.', 404);
  return data as { id: string; code: string; name: string; min_amount: number; requires_memo: boolean; address_regex: string | null };
}

export async function withdrawalFee(asset: string, networkId: string, amount: number): Promise<number> {
  const fee = applyFee(await loadFees(asset, 'withdrawal'), amount, networkId);
  return Math.round(fee * 1e8) / 1e8;
}

export async function requestWithdrawal(userId: string, i: { asset: string; networkId: string; amount: number; address: string; memo?: string; pin?: string | null }): Promise<string> {
  await assertCanTrade(userId);
  const d = createAdminClient();
  const asset = await loadAsset(i.asset);
  if (!asset.withdraw_enabled) throw new CryptoError(`${asset.symbol} withdrawals are paused right now.`, 503);
  const net = await loadNetwork(asset.symbol, i.networkId);

  const address = i.address.trim();
  if (net.address_regex && !new RegExp(net.address_regex).test(address)) throw new CryptoError(`That is not a valid ${net.name} address.`);
  if (address.length < 10 || address.length > 200) throw new CryptoError('Enter the full wallet address.');
  if (net.requires_memo && !i.memo?.trim()) throw new CryptoError(`${net.name} withdrawals need a memo or tag.`);
  if (!(i.amount > 0) || i.amount < Number(net.min_amount)) throw new CryptoError(`The smallest ${asset.symbol} withdrawal on ${net.name} is ${net.min_amount}.`);

  await requirePin(userId, i.pin);

  const { count } = await d.from('crypto_transfers').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('direction', 'withdrawal').eq('status', 'pending');
  if ((count ?? 0) >= 3) throw new CryptoError('You already have 3 withdrawals waiting to be processed.', 429);

  const fee = await withdrawalFee(asset.symbol, net.id, i.amount);
  const { data, error } = await d.rpc('request_crypto_withdrawal', {
    p_user: userId, p_asset: asset.symbol, p_network: net.id, p_amount: i.amount, p_fee: fee, p_address: address, p_memo: i.memo?.trim() || null,
  });
  if (error) {
    if (/insufficient/i.test(error.message)) throw new CryptoError(`Your ${asset.symbol} balance is too low (the fee of ${fee} ${asset.symbol} is added to the amount).`, 402);
    throw new Error(error.message);
  }
  return data as string;
}

export async function reportDeposit(userId: string, i: { asset: string; networkId: string; amount: number; txHash: string }): Promise<string> {
  await assertCanTrade(userId);
  const d = createAdminClient();
  const asset = await loadAsset(i.asset);
  if (!asset.deposit_enabled) throw new CryptoError(`${asset.symbol} deposits are paused right now.`, 503);
  const net = await loadNetwork(asset.symbol, i.networkId);
  const txHash = i.txHash.trim();
  if (!/^[A-Za-z0-9]{16,128}$/.test(txHash.replace(/^0x/i, ''))) throw new CryptoError('Paste the full transaction hash (ID).');
  if (!(i.amount > 0) || i.amount < Number(net.min_amount)) throw new CryptoError(`The smallest ${asset.symbol} deposit on ${net.name} is ${net.min_amount}.`);

  const { data: addr } = await d.from('crypto_deposit_addresses').select('address').eq('network_id', net.id).eq('is_active', true).order('created_at').limit(1).maybeSingle();
  if (!addr) throw new CryptoError('Deposits on this network are not available right now.', 503);

  const { data, error } = await d.rpc('create_crypto_deposit', { p_user: userId, p_asset: asset.symbol, p_network: net.id, p_amount: i.amount, p_tx_hash: txHash, p_address: addr.address });
  if (error) {
    if (error.code === '23505' || /duplicate/i.test(error.message)) throw new CryptoError('That transaction has already been submitted.', 409);
    throw new Error(error.message);
  }
  return data as string;
}
