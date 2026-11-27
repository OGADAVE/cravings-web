import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { ensureWallet, postLedgerEntry } from '@/lib/ledger';
import { verifyTransaction } from '@/lib/paystack';

export type SettleResult = 'success' | 'pending' | 'failed';

/**
 * Verifies a deposit with Paystack (never trusts the browser or the webhook body) and credits
 * the NGN wallet exactly once. Safe to call repeatedly and concurrently: the ledger is idempotent
 * on (wallet, 'deposit', deposit.id, 'credit'), so a retry after a crash cannot double-credit.
 */
export async function settleDeposit(reference: string): Promise<SettleResult> {
  const db = createAdminClient();

  const { data: dep, error } = await db.from('deposits').select('*').eq('reference', reference).maybeSingle();
  if (error) throw new Error(error.message);
  if (!dep) throw new Error('Unknown deposit reference');
  if (dep.status === 'success') return 'success';

  const remote = await verifyTransaction(reference);

  if (remote.status === 'success') {
    const expectedKobo = Math.round(Number(dep.amount) * 100);
    if (remote.currency !== 'NGN' || remote.amount !== expectedKobo) {
      // Money moved but it does not match what we expected: do NOT credit. Flag for admin review.
      await db.from('deposits').update({
        status: 'failed',
        raw_response: { flag: 'amount_or_currency_mismatch', expectedKobo, remote },
      }).eq('id', dep.id);
      await db.from('transactions').update({
        status: 'failed',
        failure_reason: 'Payment amount did not match; needs review',
      }).eq('id', dep.transaction_id);
      return 'failed';
    }

    const walletId = await ensureWallet(dep.user_id, 'NGN');
    await postLedgerEntry({
      walletId,
      direction: 'credit',
      amount: Number(dep.amount),
      referenceType: 'deposit',
      referenceId: dep.id,
      memo: 'Wallet funding via Paystack',
    });

    const now = new Date().toISOString();
    await db.from('deposits').update({
      status: 'success',
      verified_at: now,
      gateway_transaction_id: String(remote.id),
      channel: remote.channel ?? null,
      gateway_fee: (remote.fees ?? 0) / 100,
      raw_response: remote,
    }).eq('id', dep.id);
    await db.from('transactions').update({ status: 'success', completed_at: now }).eq('id', dep.transaction_id);
    await db.from('notifications').insert({
      user_id: dep.user_id,
      type: 'deposit',
      title: 'Wallet funded',
      body: `Your wallet was credited with ₦${Number(dep.amount).toLocaleString('en-NG')}.`,
    });
    try {
      const ref = await db.rpc('pay_referral_bonus', { p_user: dep.user_id, p_deposit: dep.id });
      if (ref.error) console.error('referral bonus check failed (deposit unaffected)', ref.error.message);
    } catch (e) {
      console.error('referral bonus check failed (deposit unaffected)', e);
    }
    return 'success';
  }

  if (remote.status === 'failed' || remote.status === 'reversed') {
    await db.from('deposits').update({ status: 'failed', raw_response: remote }).eq('id', dep.id);
    await db.from('transactions').update({ status: 'failed', failure_reason: `Payment ${remote.status}` }).eq('id', dep.transaction_id);
    return 'failed';
  }

  return 'pending'; // abandoned / ongoing / processing: nothing to do yet
}
