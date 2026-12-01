'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { ensureWallet, postLedgerEntry } from '@/lib/ledger';
import { newReference } from '@/lib/format';
import { back } from '../_lib';

const at = (id: string) => `/admin/users/${id}`;
const adjustMax = () => Number(process.env.ADMIN_ADJUST_MAX_NGN ?? 500_000);

export async function setSuspended(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'support']);
  const id = String(formData.get('id')); const suspend = formData.get('suspend') === 'true';
  const reason = String(formData.get('reason') ?? '').trim();
  if (suspend && reason.length < 5) back(at(id), 'error', 'Give a reason for suspending this account.');
  if (id === user.id) back(at(id), 'error', 'You cannot suspend your own account.');
  const d = createAdminClient();
  const { data: before } = await d.from('profiles').select('is_suspended, is_admin').eq('id', id).maybeSingle();
  if (!before) back(at(id), 'error', 'Account not found.');
  if (before.is_admin) back(at(id), 'error', 'Remove their admin role under Team before suspending them.');
  await d.from('profiles').update({ is_suspended: suspend }).eq('id', id);
  await logAdminAction({ adminId: user.id, action: suspend ? 'user.suspend' : 'user.unsuspend', targetTable: 'profiles', targetId: id, before: { is_suspended: before.is_suspended }, after: { is_suspended: suspend, reason } });
  revalidatePath(at(id));
  back(at(id), 'notice', suspend ? 'Account suspended. They cannot start new purchases or trades.' : 'Account reinstated.');
}

/** An audited wallet correction. The reason is mandatory, the nonce makes a double click harmless. */
export async function adjustWallet(formData: FormData) {
  const { user, role } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id'));
  const currency = String(formData.get('currency') ?? '').toUpperCase();
  const direction = String(formData.get('direction'));
  const amount = Number(formData.get('amount'));
  const reason = String(formData.get('reason') ?? '').trim();
  const nonce = String(formData.get('nonce') ?? '');

  if (formData.get('checked') !== 'on') back(at(id), 'error', 'Tick the box to confirm this adjustment.');
  if (!/^[0-9a-f-]{36}$/.test(nonce)) back(at(id), 'error', 'Reload the page and try again.');
  if (direction !== 'credit' && direction !== 'debit') back(at(id), 'error', 'Choose credit or debit.');
  if (!(amount > 0)) back(at(id), 'error', 'Enter an amount above zero.');
  if (reason.length < 10) back(at(id), 'error', 'Write a clear reason (at least 10 characters). It is kept in the audit log.');
  if (currency === 'NGN' && role !== 'super_admin' && amount > adjustMax()) back(at(id), 'error', `Finance can adjust up to ₦${adjustMax().toLocaleString()} at a time. Ask a super admin for more.`);

  const d = createAdminClient();
  const { data: target } = await d.from('profiles').select('id').eq('id', id).maybeSingle();
  if (!target) back(at(id), 'error', 'Account not found.');
  if (id === user.id) back(at(id), 'error', 'You cannot adjust your own wallet.');

  let message = '';
  try {
    const walletId = await ensureWallet(id, currency);
    const { data: w } = await d.from('wallets').select('balance').eq('id', walletId).single();
    const balanceAfter = await postLedgerEntry({ walletId, direction, amount, referenceType: 'admin_adjustment', referenceId: nonce, memo: `Admin adjustment: ${reason}`.slice(0, 200) });
    await d.from('transactions').insert({
      user_id: id, type: 'adjustment', status: 'success', amount, currency, reference: newReference('CRV-ADJ'), service_category: 'adjustment',
      provider: 'admin', idempotency_key: nonce, completed_at: new Date().toISOString(), metadata: { direction, reason, by: user.id },
    });
    await d.from('notifications').insert({ user_id: id, type: 'wallet', title: 'Wallet adjusted', body: `Your ${currency} wallet was ${direction === 'credit' ? 'credited' : 'debited'} by an administrator.` });
    await logAdminAction({ adminId: user.id, action: `wallet.adjust_${direction}`, targetTable: 'wallets', targetId: walletId, before: { balance: Number(w?.balance) }, after: { balance: balanceAfter, amount, currency, reason } });
    message = `Done. New ${currency} balance: ${balanceAfter.toLocaleString()}.`;
  } catch (e) {
    back(at(id), 'error', e instanceof Error ? e.message : 'Could not adjust the wallet.');
  }
  revalidatePath(at(id));
  back(at(id), 'notice', message);
}

export async function reviewKyc(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'support']);
  const id = String(formData.get('user_id')); const sub = String(formData.get('submission_id'));
  const decision = String(formData.get('decision')); const note = String(formData.get('note') ?? '').trim();
  if (decision !== 'approve' && decision !== 'reject') back(at(id), 'error', 'Choose approve or reject.');
  if (decision === 'reject' && note.length < 3) back(at(id), 'error', 'Give a short reason for rejecting.');
  const d = createAdminClient();
  const { data: s } = await d.from('kyc_submissions').select('id, tier, status').eq('id', sub).eq('user_id', id).maybeSingle();
  if (!s) back(at(id), 'error', 'Submission not found.');
  if (s.status !== 'pending') back(at(id), 'error', `That submission is already ${s.status}.`);
  const now = new Date().toISOString();
  await d.from('kyc_submissions').update({ status: decision === 'approve' ? 'approved' : 'rejected', reviewed_by: user.id, reviewed_at: now, review_note: note || null }).eq('id', sub);
  await d.from('profiles').update(decision === 'approve' ? { kyc_tier: s.tier, kyc_status: 'approved' } : { kyc_status: 'rejected' }).eq('id', id);
  await d.from('notifications').insert({ user_id: id, type: 'kyc', title: decision === 'approve' ? 'Verification approved' : 'Verification not approved', body: decision === 'approve' ? `You are now verified at level ${s.tier}.` : `Your verification was not approved: ${note}` });
  await logAdminAction({ adminId: user.id, action: `kyc.${decision}`, targetTable: 'kyc_submissions', targetId: sub, before: { status: s.status }, after: { decision, tier: s.tier, note } });
  revalidatePath(at(id));
  back(at(id), 'notice', decision === 'approve' ? `Approved at level ${s.tier}.` : 'Rejected.');
}

/** For a customer locked out of their PIN who cannot use the self-service reset. They must set a new one before moving money. */
export async function resetUserPin(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'support']);
  const id = String(formData.get('id'));
  const d = createAdminClient();
  const { error } = await d.from('user_pins').delete().eq('user_id', id);
  if (error) back(at(id), 'error', `Could not reset: ${error.message}`);
  await d.from('notifications').insert({ user_id: id, type: 'security', title: 'Transaction PIN reset', body: 'Support reset your transaction PIN. Set a new one under Security before your next withdrawal or large purchase. If you did not ask for this, contact support now.' });
  await logAdminAction({ adminId: user.id, action: 'user.pin_reset', targetTable: 'user_pins', targetId: id });
  revalidatePath(at(id));
  back(at(id), 'notice', 'PIN cleared. The customer has to set a new one.');
}
