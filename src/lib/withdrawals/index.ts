import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { newReference } from '@/lib/format';
import { createRecipient, initiateTransfer, listBanks, resolveAccount, verifyTransfer } from '@/lib/paystack';
import { signVerified, readVerified } from '@/lib/purchases/validation';
import { InsufficientBalanceError } from '@/lib/purchases/errors';
import { requirePin } from '@/lib/pin';

/*
 * Withdrawals follow the same money rules as purchases:
 *  1. The wallet is debited (with the daily-limit check) in ONE database transaction before Paystack is called.
 *  2. The withdrawal row exists BEFORE the call, so a crash cannot lose track of it.
 *  3. A transfer is never sent twice. An unclear answer (timeout, 5xx, pending, otp) is verified by its reference.
 *  4. The customer is refunded only when Paystack confirms the transfer failed, was reversed or abandoned.
 *  5. If a transfer is reported paid AFTER a refund, no money moves: it is held for a human.
 */

export class WithdrawalError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = 'WithdrawalError'; }
}

const db = () => createAdminClient();
const OPEN = ['submitting', 'processing', 'unknown', 'needs_review'];
const MAX_WAIT_MIN = Number(process.env.WITHDRAWAL_MAX_WAIT_MIN ?? 60);
const NOT_FOUND_GRACE_SEC = 180;
const BACKOFF_SEC = [30, 60, 120, 300, 600, 900];
const naira = (n: unknown) => `₦${Number(n).toLocaleString('en-NG')}`;

export type WithdrawalConfig = {
  enabled: boolean; min: number; max: number; feeType: 'flat' | 'percent'; feeValue: number; minTier: number;
  requireNameMatch: boolean; dailyLimits: Record<string, number>;
};

export async function loadWithdrawalConfig(): Promise<WithdrawalConfig> {
  const [{ data: svc }, { data: set }] = await Promise.all([
    db().from('services').select('is_enabled, min_amount, max_amount, margin_type, margin_value, min_kyc_tier').eq('code', 'withdrawal').maybeSingle(),
    db().from('app_settings').select('value').eq('key', 'withdrawal').maybeSingle(),
  ]);
  const v = (set?.value ?? {}) as { require_name_match?: boolean; daily_limits?: Record<string, number> };
  return {
    enabled: Boolean(svc?.is_enabled), min: Number(svc?.min_amount ?? 1000), max: Number(svc?.max_amount ?? 500000),
    feeType: svc?.margin_type === 'percent' ? 'percent' : 'flat', feeValue: Number(svc?.margin_value ?? 0),
    minTier: Number(svc?.min_kyc_tier ?? 1), requireNameMatch: v.require_name_match !== false, dailyLimits: v.daily_limits ?? {},
  };
}

export const withdrawalFee = (c: Pick<WithdrawalConfig, 'feeType' | 'feeValue'>, amount: number) =>
  Math.round((c.feeType === 'flat' ? c.feeValue : (amount * c.feeValue) / 100) * 100) / 100;

/** Daily limit for a verification tier: that tier's own limit, else the nearest lower one, else the smallest defined. */
export function dailyLimitFor(c: Pick<WithdrawalConfig, 'dailyLimits'>, tier: number): number | null {
  const entries = Object.entries(c.dailyLimits).map(([k, v]) => [Number(k), Number(v)] as const).filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v)).sort((a, b) => a[0] - b[0]);
  if (entries.length === 0) return null;
  const lower = entries.filter(([k]) => k <= tier);
  return (lower.length ? lower[lower.length - 1] : entries[0])[1];
}

const tokens = (s: string) => s.toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);

/** Account must belong to the customer: at least two names in common (or the one name they have). */
export function namesMatch(profileName: string | null | undefined, accountName: string): boolean {
  const mine = tokens(profileName ?? '');
  const theirs = new Set(tokens(accountName));
  if (mine.length === 0) return false;
  const common = mine.filter((t) => theirs.has(t)).length;
  return mine.length === 1 ? common === 1 : common >= 2;
}

async function bankName(code: string): Promise<string> {
  try { return (await listBanks()).find((b) => b.code === code)?.name ?? code; } catch { return code; }
}

async function profileFor(userId: string) {
  const { data } = await db().from('profiles').select('full_name, kyc_tier, is_suspended').eq('id', userId).maybeSingle();
  if (!data) throw new WithdrawalError('Account not found.', 404);
  if (data.is_suspended) throw new WithdrawalError('This account is suspended. Contact support.', 403);
  return data as { full_name: string | null; kyc_tier: number; is_suspended: boolean };
}

function assertTier(cfg: WithdrawalConfig, tier: number) {
  if (tier < cfg.minTier) throw new WithdrawalError(`Withdrawals need verification Tier ${cfg.minTier}. Complete identity verification under Profile first.`, 403);
}

/** Look up the account holder's name and sign a short-lived proof, so the payout cannot go to a different account. */
export async function verifyAccount(userId: string, bankCode: string, accountNumber: string) {
  if (!/^\d{10}$/.test(accountNumber)) throw new WithdrawalError('Enter the 10-digit account number.');
  const cfg = await loadWithdrawalConfig();
  if (!cfg.enabled) throw new WithdrawalError('Withdrawals are not available right now.', 503);
  const profile = await profileFor(userId);
  assertTier(cfg, profile.kyc_tier);

  const r = await resolveAccount(accountNumber, bankCode);
  if (!r.ok) throw new WithdrawalError(r.reason === 'not_found' ? "We couldn't find that account. Check the bank and number." : 'Account lookup is unavailable right now. Please try again shortly.', r.reason === 'not_found' ? 422 : 503);
  if (cfg.requireNameMatch && !namesMatch(profile.full_name, r.accountName)) {
    throw new WithdrawalError(`The account name (${r.accountName}) does not match the name on your Cravings profile. You can only withdraw to an account in your own name.`, 403);
  }
  const token = signVerified({ userId, service: 'withdrawal', scope: bankCode, variant: '', account: accountNumber, customerName: r.accountName });
  return { accountName: r.accountName, bankName: await bankName(bankCode), token };
}

async function claim(id: string, seconds = 120): Promise<boolean> {
  const now = new Date();
  const { data } = await db().from('bank_withdrawals').update({ lock_until: new Date(now.getTime() + seconds * 1000).toISOString() })
    .eq('id', id).or(`lock_until.is.null,lock_until.lt.${now.toISOString()}`).select('id');
  return (data?.length ?? 0) === 1;
}
const release = (id: string) => db().from('bank_withdrawals').update({ lock_until: null }).eq('id', id);

async function notify(userId: string, title: string, body: string) {
  await db().from('notifications').insert({ user_id: userId, type: 'withdrawal', title, body });
}

async function markPaid(w: any, transferCode?: string | null) {
  const { data } = await db().rpc('complete_bank_withdrawal', { p_withdrawal: w.id, p_provider_ref: transferCode ?? null });
  if (data === 'paid') {
    await notify(w.user_id, 'Withdrawal sent', `${naira(w.amount)} is on its way to ${w.account_name} at ${w.bank_name}. Your bank can take a few minutes to show it.`);
    await db().from('saved_bank_accounts').update({ last_used_at: new Date().toISOString() }).eq('user_id', w.user_id).eq('bank_code', w.bank_code).eq('account_number', w.account_number);
  }
  return data as string;
}

async function refund(w: any, reason: string) {
  const { data, error } = await db().rpc('refund_bank_withdrawal', { p_withdrawal: w.id, p_reason: reason });
  if (error) throw new Error(error.message);
  if (data === 'refunded') await notify(w.user_id, 'Withdrawal refunded', `We could not complete your withdrawal. ${naira(Number(w.amount) + Number(w.fee))} was returned to your wallet.`);
}

const soon = (s = 30) => new Date(Date.now() + s * 1000).toISOString();

/** Send the transfer. Caller holds the lock and the row is in 'submitting'. */
async function submit(w: any) {
  const res = await initiateTransfer({ amountKobo: Math.round(Number(w.amount) * 100), recipient: w.recipient_code, reference: w.reference, reason: 'Cravings withdrawal' });
  const d = db();
  switch (res.state) {
    case 'success': await markPaid(w, res.transferCode); break;
    case 'processing':
      await d.from('bank_withdrawals').update({ status: 'processing', provider_reference: res.transferCode ?? null, next_check_at: soon(), failure_reason: res.note === 'otp_required' ? 'Paystack is waiting for an OTP. Turn transfer OTP off in your Paystack settings.' : null }).eq('id', w.id);
      break;
    case 'unknown':
      await d.from('bank_withdrawals').update({ status: 'unknown', failure_reason: res.reason, next_check_at: soon() }).eq('id', w.id);
      break;
    case 'failed': await refund(w, res.reason); break;
    case 'not_found': break;
  }
}

export async function startWithdrawal(userId: string, i: { bankCode: string; accountNumber: string; amount: number; verification: string; idempotencyKey: string; pin?: string | null }) {
  const d = db();
  const existing = await d.from('bank_withdrawals').select('id, status').eq('user_id', userId).eq('idempotency_key', i.idempotencyKey).maybeSingle();
  if (existing.data) return { id: existing.data.id as string, status: existing.data.status as string };

  const cfg = await loadWithdrawalConfig();
  if (!cfg.enabled) throw new WithdrawalError('Withdrawals are not available right now.', 503);
  const profile = await profileFor(userId);
  assertTier(cfg, profile.kyc_tier);

  if (!Number.isInteger(i.amount) || i.amount < cfg.min || i.amount > cfg.max) throw new WithdrawalError(`Enter a whole amount between ${naira(cfg.min)} and ${naira(cfg.max)}.`);
  const v = readVerified(i.verification);
  if (!v || v.userId !== userId || v.service !== 'withdrawal' || v.scope !== i.bankCode || v.account !== i.accountNumber) throw new WithdrawalError('Please verify the account again before withdrawing.');
  if (cfg.requireNameMatch && !namesMatch(profile.full_name, v.customerName)) throw new WithdrawalError('You can only withdraw to an account in your own name.', 403);

  await requirePin(userId, i.pin); // before anything is created or charged

  const fee = withdrawalFee(cfg, i.amount);
  const saved = await d.from('saved_bank_accounts').select('recipient_code').eq('user_id', userId).eq('bank_code', i.bankCode).eq('account_number', i.accountNumber).maybeSingle();
  let recipient: string | undefined = saved.data?.recipient_code;
  if (!recipient) {
    try { recipient = await createRecipient({ name: v.customerName, accountNumber: i.accountNumber, bankCode: i.bankCode }); }
    catch { throw new WithdrawalError('Bank withdrawals are temporarily unavailable. You have not been charged.', 503); }
  }
  const name = await bankName(i.bankCode);

  const { data: id, error } = await d.rpc('create_bank_withdrawal', {
    p_user: userId, p_idem: i.idempotencyKey, p_bank_code: i.bankCode, p_bank_name: name, p_account_number: i.accountNumber, p_account_name: v.customerName,
    p_recipient: recipient, p_amount: i.amount, p_fee: fee, p_reference: newReference('CRV-BWD'), p_daily_limit: dailyLimitFor(cfg, profile.kyc_tier),
  });
  if (error) {
    if (error.code === '23505') {
      const again = await d.from('bank_withdrawals').select('id, status').eq('user_id', userId).eq('idempotency_key', i.idempotencyKey).maybeSingle();
      if (again.data) return { id: again.data.id as string, status: again.data.status as string };
    }
    if (/insufficient/i.test(error.message)) throw new InsufficientBalanceError();
    const m = error.message.match(/Daily limit exceeded: ([\d.]+)/);
    if (m) throw new WithdrawalError(Number(m[1]) > 0 ? `You can withdraw ${naira(Number(m[1]))} more today.` : 'You have reached your daily withdrawal limit. Verify at the next tier to raise it.', 403);
    throw new Error(error.message);
  }

  await d.from('saved_bank_accounts').upsert({ user_id: userId, bank_code: i.bankCode, bank_name: name, account_number: i.accountNumber, account_name: v.customerName, recipient_code: recipient, last_used_at: new Date().toISOString() }, { onConflict: 'user_id,bank_code,account_number' });

  const wid = id as string;
  if (await claim(wid)) {
    try {
      const { data: w } = await d.from('bank_withdrawals').select('*').eq('id', wid).single();
      if (w?.status === 'submitting') await submit(w);
    } catch (e) {
      console.error('withdrawal submit failed; reconciler will verify it', wid, e);
    } finally { await release(wid); }
  }
  const { data: final } = await d.from('bank_withdrawals').select('status').eq('id', wid).single();
  return { id: wid, status: (final?.status as string) ?? 'processing' };
}

async function schedule(w: any, seconds?: number) {
  await db().from('bank_withdrawals').update({
    check_count: (w.check_count ?? 0) + 1,
    next_check_at: soon(seconds ?? BACKOFF_SEC[Math.min(w.check_count ?? 0, BACKOFF_SEC.length - 1)]),
  }).eq('id', w.id);
}

async function hold(w: any, why: string) {
  await db().from('bank_withdrawals').update({ status: 'needs_review', failure_reason: why }).eq('id', w.id).in('status', ['submitting', 'processing', 'unknown']);
}

/** Ask Paystack what happened and act on the answer. Webhooks call this too; a webhook is never trusted as the answer. */
export async function reconcileWithdrawal(id: string): Promise<string> {
  const d = db();
  const { data: w } = await d.from('bank_withdrawals').select('*').eq('id', id).maybeSingle();
  if (!w || !OPEN.includes(w.status)) return 'closed';
  if (!(await claim(id))) return 'busy';
  try {
    const ageSec = (Date.now() - new Date(w.created_at).getTime()) / 1000;
    const ageMin = ageSec / 60;
    if (w.status === 'submitting' && ageSec < 90) return 'in_flight';

    const res = await verifyTransfer(w.reference);
    switch (res.state) {
      case 'success': return `success:${await markPaid(w, res.transferCode)}`;
      case 'failed': await refund(w, res.reason); return 'refunded';
      case 'not_found':
        if (ageSec >= NOT_FOUND_GRACE_SEC) { await refund(w, 'Paystack has no record of this transfer'); return 'refunded'; }
        await schedule(w, 60); return 'not_found_wait';
      case 'processing':
        if (w.status !== 'processing' && w.status !== 'needs_review') await d.from('bank_withdrawals').update({ status: 'processing', provider_reference: res.transferCode ?? w.provider_reference }).eq('id', id);
        if (ageMin > MAX_WAIT_MIN) await hold(w, `Still pending at Paystack after ${MAX_WAIT_MIN} minutes`);
        await schedule(w); return 'processing';
      case 'unknown':
        if (ageMin > MAX_WAIT_MIN) await hold(w, `Could not confirm with Paystack (${res.reason})`);
        await schedule(w); return 'unknown';
    }
  } finally { await release(id); }
}

/** transfer.reversed after we marked it paid: the money came back to Paystack, so the customer is owed it. Hold it. */
export async function handleTransferEvent(event: string, reference: string): Promise<string> {
  const d = db();
  const { data: w } = await d.from('bank_withdrawals').select('*').eq('reference', reference).maybeSingle();
  if (!w) return 'unmatched';
  if (w.status === 'success' && event === 'transfer.reversed') {
    const res = await verifyTransfer(reference);
    if (res.state === 'failed') {
      await d.from('bank_withdrawals').update({ status: 'needs_review', failure_reason: 'Reversed after being marked paid. Check, then refund the customer.' }).eq('id', w.id).eq('status', 'success');
      return 'held_reversed';
    }
    return 'ignored';
  }
  return reconcileWithdrawal(w.id);
}

export async function reconcileWithdrawalsDue(limit = 20) {
  const d = db();
  const { data: due } = await d.from('bank_withdrawals').select('id').in('status', OPEN)
    .or(`next_check_at.is.null,next_check_at.lte.${new Date().toISOString()}`).order('created_at').limit(limit);
  const results: Record<string, number> = {};
  for (const w of due ?? []) {
    let r: string;
    try { r = await reconcileWithdrawal(w.id); } catch (e) { r = 'exception'; console.error('reconcile withdrawal', w.id, e); }
    results[r] = (results[r] ?? 0) + 1;
  }
  return { checked: due?.length ?? 0, results };
}

/** Admin resolution of a held withdrawal after checking Paystack's dashboard. */
export async function resolveHeld(id: string, outcome: 'paid' | 'refund') {
  if (!(await claim(id))) throw new Error('That withdrawal is being processed right now. Try again in a moment.');
  try {
    const { data: w } = await db().from('bank_withdrawals').select('*').eq('id', id).maybeSingle();
    if (!w || w.status !== 'needs_review') return 'no_longer_held';
    if (outcome === 'paid') return `paid:${await markPaid(w, w.provider_reference)}`;
    await refund(w, 'Confirmed not paid by admin');
    return 'refunded';
  } finally { await release(id); }
}
