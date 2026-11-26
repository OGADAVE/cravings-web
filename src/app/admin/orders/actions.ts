'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { claimOrder, releaseOrder, refundOrder, settleSuccess } from '@/lib/purchases/orchestrator';
import { back } from '../_lib';

const PATH = '/admin/orders';

/**
 * Resolve an order held for review, after the admin has checked the provider's own dashboard.
 *  delivered: the provider confirms the customer received it. Keeps the debit.
 *  refund:    the provider confirms it did NOT deliver. Marks the open attempts failed, then refunds.
 */
export async function resolveHeldOrder(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id'));
  const outcome = String(formData.get('outcome'));
  if (formData.get('checked') !== 'on') back(PATH, 'error', 'Tick the box to confirm you checked the provider dashboard.');
  if (outcome !== 'delivered' && outcome !== 'refund') back(PATH, 'error', 'Choose an outcome.');

  if (!(await claimOrder(id, 120))) back(PATH, 'error', 'That order is being processed right now. Try again in a moment.');
  const d = createAdminClient();
  let message = '';
  try {
    const { data: order } = await d.from('vtu_orders').select('*').eq('id', id).maybeSingle();
    if (!order || order.status !== 'needs_review') {
      message = 'That order is no longer waiting for review.';
    } else {
      const { data: attempts } = await d.from('purchase_attempts').select('*').eq('order_id', id).order('attempt_no', { ascending: false });
      const open = (attempts ?? []).filter((a) => ['submitting', 'processing', 'unknown'].includes(a.status));
      if (outcome === 'delivered') {
        const target = open[0] ?? attempts?.[0];
        if (!target) throw new Error('No attempt to attach the delivery to');
        for (const a of open.filter((x) => x.id !== target.id)) {
          await d.from('purchase_attempts').update({ status: 'failed', failure_reason: 'Superseded by manual confirmation', resolved_at: new Date().toISOString() }).eq('id', a.id);
        }
        await settleSuccess(id, target.id, target.provider_reference, { manual: true, by: user.id });
        message = 'Marked delivered. The customer keeps the purchase.';
      } else {
        for (const a of open) {
          await d.from('purchase_attempts').update({ status: 'failed', failure_reason: 'Confirmed not delivered by admin', resolved_at: new Date().toISOString() }).eq('id', a.id);
        }
        await refundOrder(id, 'Confirmed not delivered by admin');
        message = 'Refunded to the customer\'s wallet.';
      }
      await logAdminAction({ adminId: user.id, action: `order.resolve_${outcome}`, targetTable: 'vtu_orders', targetId: id, before: { status: order.status }, after: { outcome } });
    }
  } catch (e) {
    await releaseOrder(id);
    back(PATH, 'error', e instanceof Error ? e.message : 'Could not resolve the order.');
  }
  await releaseOrder(id);
  revalidatePath(PATH); revalidatePath('/admin');
  back(PATH, 'notice', message);
}
