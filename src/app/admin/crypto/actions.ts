'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { unitPrices, type AssetRow } from '@/lib/crypto/pricing';
import { NETWORK_PRESETS } from '@/lib/crypto/presets';
import { back } from '../_lib';

const PATH = '/admin/crypto';
const num = (v: FormDataEntryValue | null) => (v === null || String(v).trim() === '' ? null : Number(v));
const flag = (f: FormData, k: string) => f.get(k) === 'on';
const done = (msg: string): never => { revalidatePath(PATH); revalidatePath('/dashboard/crypto'); return back(PATH, 'notice', msg); };

export async function saveAsset(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const symbol = String(formData.get('symbol') ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2,10}$/.test(symbol)) back(PATH, 'error', 'Use 2 to 10 letters or numbers for the symbol.');

  const row = {
    symbol, name: String(formData.get('name') ?? '').trim() || symbol,
    decimals: Number(formData.get('decimals') ?? 8), pricing_mode: String(formData.get('pricing_mode')) === 'manual' ? 'manual' : 'market',
    ref_symbol: String(formData.get('ref_symbol') ?? '').trim().toUpperCase() || null,
    manual_usd_price: num(formData.get('manual_usd_price')), buy_rate_ngn: num(formData.get('buy_rate_ngn')), sell_rate_ngn: num(formData.get('sell_rate_ngn')),
    buy_margin_percent: num(formData.get('buy_margin_percent')) ?? 0, sell_margin_percent: num(formData.get('sell_margin_percent')) ?? 0,
    min_order_ngn: num(formData.get('min_order_ngn')), max_order_ngn: num(formData.get('max_order_ngn')),
    is_enabled: flag(formData, 'is_enabled'), buy_enabled: flag(formData, 'buy_enabled'), sell_enabled: flag(formData, 'sell_enabled'),
    deposit_enabled: flag(formData, 'deposit_enabled'), withdraw_enabled: flag(formData, 'withdraw_enabled'),
  };
  if (!Number.isInteger(row.decimals) || row.decimals < 0 || row.decimals > 18) back(PATH, 'error', 'Decimals must be 0 to 18.');
  if (row.min_order_ngn !== null && row.max_order_ngn !== null && row.min_order_ngn > row.max_order_ngn) back(PATH, 'error', 'Smallest trade cannot exceed the largest.');

  // Before an asset goes live it must be able to produce a sane price.
  if (row.is_enabled) {
    if (symbol === 'USDT' && row.pricing_mode !== 'manual') back(PATH, 'error', 'USDT is the base for all prices: use manual pricing with your own buy and sell rates.');
    try { await unitPrices(row as unknown as AssetRow); } catch {
      back(PATH, 'error', row.pricing_mode === 'manual'
        ? 'Cannot enable: set both rates, and the sell rate must be below the buy rate.'
        : 'Cannot enable: it needs a USDT asset with manual rates, plus a price source (Bybit symbol such as BTCUSDT, or a manual USD price), and a positive margin so sell stays below buy.');
    }
  }

  const { data: before } = await d.from('crypto_assets').select('*').eq('symbol', symbol).maybeSingle();
  const { error } = await d.from('crypto_assets').upsert(row, { onConflict: 'symbol' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: before ? 'crypto.asset_update' : 'crypto.asset_create', targetTable: 'crypto_assets', targetId: symbol, before, after: row });
  done(`${symbol} saved.`);
}

export async function removeAsset(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const symbol = String(formData.get('symbol'));
  const { data: before } = await d.from('crypto_assets').select('*').eq('symbol', symbol).maybeSingle();
  if (!before) back(PATH, 'error', 'Not found.');
  const del = await d.from('crypto_assets').delete().eq('symbol', symbol);
  if (del.error) {
    // It has history (wallets, trades, transfers): switch it off instead of erasing records.
    await d.from('crypto_assets').update({ is_enabled: false }).eq('symbol', symbol);
    await logAdminAction({ adminId: user.id, action: 'crypto.asset_disable', targetTable: 'crypto_assets', targetId: symbol, before, after: { is_enabled: false } });
    done(`${symbol} has history, so it was switched off instead of deleted.`);
  }
  await logAdminAction({ adminId: user.id, action: 'crypto.asset_remove', targetTable: 'crypto_assets', targetId: symbol, before });
  done(`${symbol} removed.`);
}

export async function saveNetwork(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const asset = String(formData.get('asset_symbol'));
  const code = String(formData.get('code') ?? '').trim().toUpperCase();
  const regex = String(formData.get('address_regex') ?? '').trim();
  if (!/^[A-Z0-9_-]{2,20}$/.test(code)) back(PATH, 'error', 'Network code: 2 to 20 letters or numbers (for example TRC20).');
  if (regex) { try { new RegExp(regex); } catch { back(PATH, 'error', 'That address pattern is not a valid regular expression.'); } }
  const row = {
    asset_symbol: asset, code, name: String(formData.get('name') ?? '').trim() || code,
    confirmations: Number(formData.get('confirmations') ?? 1), min_amount: num(formData.get('min_amount')) ?? 0,
    requires_memo: flag(formData, 'requires_memo'), address_regex: regex || null, is_enabled: flag(formData, 'is_enabled'),
  };
  const { error } = await d.from('crypto_networks').upsert(row, { onConflict: 'asset_symbol,code' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'crypto.network_save', targetTable: 'crypto_networks', targetId: `${asset}:${code}`, after: row });
  done(`${asset} ${code} saved.`);
}

export async function toggleNetwork(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const id = String(formData.get('id')); const enable = formData.get('enable') === 'true';
  await createAdminClient().from('crypto_networks').update({ is_enabled: enable }).eq('id', id);
  await logAdminAction({ adminId: user.id, action: enable ? 'crypto.network_enable' : 'crypto.network_disable', targetTable: 'crypto_networks', targetId: id });
  done(`Network ${enable ? 'enabled' : 'disabled'}.`);
}

export async function removeNetwork(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const id = String(formData.get('id'));
  const del = await d.from('crypto_networks').delete().eq('id', id);
  if (del.error) {
    await d.from('crypto_networks').update({ is_enabled: false }).eq('id', id);
    await logAdminAction({ adminId: user.id, action: 'crypto.network_disable', targetTable: 'crypto_networks', targetId: id });
    done('That network has history, so it was switched off instead of deleted.');
  }
  await logAdminAction({ adminId: user.id, action: 'crypto.network_remove', targetTable: 'crypto_networks', targetId: id });
  done('Network removed.');
}

export async function addAddress(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const networkId = String(formData.get('network_id'));
  const address = String(formData.get('address') ?? '').trim();
  const { data: net } = await d.from('crypto_networks').select('name, address_regex').eq('id', networkId).maybeSingle();
  if (!net) back(PATH, 'error', 'Network not found.');
  if (address.length < 10) back(PATH, 'error', 'Enter the full address.');
  if (net.address_regex && !new RegExp(net.address_regex).test(address)) back(PATH, 'error', `That does not look like a valid ${net.name} address. Check it carefully: customers will send real money here.`);
  const { error } = await d.from('crypto_deposit_addresses').insert({ network_id: networkId, address, memo: String(formData.get('memo') ?? '').trim() || null, label: String(formData.get('label') ?? '').trim() || null });
  if (error) back(PATH, 'error', error.code === '23505' ? 'That address is already on this network.' : `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'crypto.address_add', targetTable: 'crypto_deposit_addresses', targetId: networkId, after: { address } });
  done('Deposit address added.');
}

export async function setAddressActive(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const id = String(formData.get('id')); const active = formData.get('active') === 'true';
  const d = createAdminClient();
  if (active) { // customers are shown the oldest active address: make this the only active one on its network
    const { data: a } = await d.from('crypto_deposit_addresses').select('network_id').eq('id', id).maybeSingle();
    if (a) await d.from('crypto_deposit_addresses').update({ is_active: false }).eq('network_id', a.network_id);
  }
  await d.from('crypto_deposit_addresses').update({ is_active: active }).eq('id', id);
  await logAdminAction({ adminId: user.id, action: active ? 'crypto.address_activate' : 'crypto.address_deactivate', targetTable: 'crypto_deposit_addresses', targetId: id });
  done(active ? 'Address is now the one customers see.' : 'Address switched off.');
}

export async function removeAddress(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const id = String(formData.get('id'));
  await createAdminClient().from('crypto_deposit_addresses').delete().eq('id', id);
  await logAdminAction({ adminId: user.id, action: 'crypto.address_remove', targetTable: 'crypto_deposit_addresses', targetId: id });
  done('Address removed.');
}

export async function addFee(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const side = String(formData.get('side')); const type = String(formData.get('fee_type'));
  const value = Number(formData.get('fee_value'));
  if (!['buy', 'sell', 'withdrawal'].includes(side) || !['percent', 'flat'].includes(type) || !(value >= 0)) back(PATH, 'error', 'Enter a valid fee.');
  const row = {
    asset_symbol: String(formData.get('asset_symbol')), side, fee_type: type, fee_value: value,
    network_id: String(formData.get('network_id') ?? '') || null, min_fee: num(formData.get('min_fee')), max_fee: num(formData.get('max_fee')),
  };
  const { error } = await createAdminClient().from('crypto_fees').insert(row);
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'crypto.fee_add', targetTable: 'crypto_fees', targetId: `${row.asset_symbol}:${side}`, after: row });
  done('Fee added.');
}

export async function removeFee(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const id = String(formData.get('id'));
  await createAdminClient().from('crypto_fees').delete().eq('id', id);
  await logAdminAction({ adminId: user.id, action: 'crypto.fee_remove', targetTable: 'crypto_fees', targetId: id });
  done('Fee removed.');
}

/** One click: add a well-known network for a coin you have already added, with its address pattern and minimums filled in. */
export async function addNetworkPreset(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const preset = NETWORK_PRESETS.find((p) => p.id === String(formData.get('preset')));
  if (!preset) back(PATH, 'error', 'Choose a network.');
  const d = createAdminClient();
  const { data: asset } = await d.from('crypto_assets').select('symbol').eq('symbol', preset.asset).maybeSingle();
  if (!asset) back(PATH, 'error', `Add ${preset.asset} first.`);
  const minRaw = String(formData.get('min_amount') ?? '').trim();
  const min = minRaw === '' ? preset.min : Number(minRaw);
  if (!(min >= 0)) back(PATH, 'error', 'The smallest amount must be 0 or more.');
  const row = { asset_symbol: preset.asset, code: preset.code, name: preset.name, confirmations: preset.confirmations, min_amount: min, requires_memo: false, address_regex: preset.regex, is_enabled: flag(formData, 'is_enabled') };
  const { error } = await d.from('crypto_networks').upsert(row, { onConflict: 'asset_symbol,code' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'crypto.network_preset', targetTable: 'crypto_networks', targetId: preset.id, after: row });
  done(`${preset.asset} on ${preset.name} added. Next, add the deposit address customers will send to.`);
}

/** Open or close crypto for customers, and choose the verification tier it needs. */
export async function saveCryptoService(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const enabled = formData.get('enabled') === 'on';
  const tier = Number(formData.get('minTier'));
  if (!Number.isInteger(tier) || tier < 0 || tier > 2) back(PATH, 'error', 'The verification tier must be 0, 1 or 2.');

  if (enabled) {
    const { data: live } = await d.from('crypto_assets').select('*').eq('is_enabled', true);
    let priced = 0;
    for (const a of live ?? []) { try { await unitPrices(a as unknown as AssetRow); priced += 1; } catch { /* not usable yet */ } }
    if (priced === 0) back(PATH, 'error', 'Cannot open crypto yet: no listed coin has a valid price. Add USDT with your rates first.');
  }
  const { data: before } = await d.from('services').select('is_enabled, min_kyc_tier').eq('code', 'crypto').maybeSingle();
  const { error } = await d.from('services').update({ is_enabled: enabled, min_kyc_tier: tier, updated_by: user.id }).eq('code', 'crypto');
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'crypto.service', targetTable: 'services', targetId: 'crypto', before, after: { enabled, tier } });
  revalidatePath('/admin'); revalidatePath('/dashboard');
  done(enabled ? 'Crypto is now open to customers.' : 'Crypto is switched off.');
}
