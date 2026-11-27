'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { settleDeposit } from '@/lib/deposits';
import { reconcileAttempt } from '@/lib/purchases/reconcile';
import { back } from '../_lib';

const at = (id: string) => `/admin/transactions/${id}`;

/** Ask the provider again what happened to an order's open attempts. Safe: it only reads, then applies the normal rules. */
export async function recheckOrder(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance', 'support']);
  const tx = String(formData.get('tx')); const orderId = String(formData.get('order'));
  const d = createAdminClient();
  const { data: open } = await d.from('purchase_attempts').select('id').eq('order_id', orderId).in('status', ['submitting', 'processing', 'unknown']);
  if (!open?.length) back(at(tx), 'error', 'No open attempts to check.');
  const results: string[] = [];
  for (const a of open) results.push(await reconcileAttempt(a.id).catch((e) => `error: ${e instanceof Error ? e.message : 'failed'}`));
  await logAdminAction({ adminId: user.id, action: 'order.recheck', targetTable: 'vtu_orders', targetId: orderId, after: { results } });
  revalidatePath(at(tx));
  back(at(tx), 'notice', `Checked with the provider: ${results.join(', ')}.`);
}

/** Re-verify a Paystack deposit by its reference. Credits once, never twice. */
export async function reverifyDeposit(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const tx = String(formData.get('tx')); const reference = String(formData.get('reference'));
  let result: string;
  try { result = await settleDeposit(reference); } catch (e) { back(at(tx), 'error', e instanceof Error ? e.message : 'Could not verify.'); }
  await logAdminAction({ adminId: user.id, action: 'deposit.reverify', targetTable: 'deposits', targetId: reference, after: { result } });
  revalidatePath(at(tx));
  back(at(tx), 'notice', `Paystack says: ${result}.`);
}
