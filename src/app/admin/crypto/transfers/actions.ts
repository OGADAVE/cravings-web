'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { back } from '../../_lib';

const PATH = '/admin/crypto/transfers';
const finish = (msg: string): never => { revalidatePath(PATH); revalidatePath('/admin/crypto'); return back(PATH, 'notice', msg); };

export async function confirmDeposit(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id')); const amount = Number(formData.get('amount'));
  if (formData.get('checked') !== 'on') back(PATH, 'error', 'Tick the box to confirm you checked the blockchain.');
  if (!(amount > 0)) back(PATH, 'error', 'Enter the amount that actually arrived.');
  const { error } = await createAdminClient().rpc('complete_crypto_deposit', { p_transfer: id, p_admin: user.id, p_amount: amount });
  if (error) back(PATH, 'error', error.message);
  await logAdminAction({ adminId: user.id, action: 'crypto.deposit_confirm', targetTable: 'crypto_transfers', targetId: id, after: { amount } });
  finish('Deposit confirmed and credited.');
}

export async function completeWithdrawal(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id')); const hash = String(formData.get('tx_hash') ?? '').trim();
  if (hash.length < 10) back(PATH, 'error', 'Enter the transaction hash of the payment you sent.');
  const { error } = await createAdminClient().rpc('complete_crypto_withdrawal', { p_transfer: id, p_admin: user.id, p_tx_hash: hash });
  if (error) back(PATH, 'error', error.message);
  await logAdminAction({ adminId: user.id, action: 'crypto.withdrawal_complete', targetTable: 'crypto_transfers', targetId: id, after: { tx_hash: hash } });
  finish('Withdrawal marked as sent.');
}

export async function rejectTransfer(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id')); const note = String(formData.get('note') ?? '').trim();
  if (note.length < 3) back(PATH, 'error', 'Give the customer a short reason.');
  const { error } = await createAdminClient().rpc('reject_crypto_transfer', { p_transfer: id, p_admin: user.id, p_note: note });
  if (error) back(PATH, 'error', error.message);
  await logAdminAction({ adminId: user.id, action: 'crypto.transfer_reject', targetTable: 'crypto_transfers', targetId: id, after: { note } });
  finish('Declined. A declined withdrawal is returned to the customer in full.');
}
