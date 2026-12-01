import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter } from './adapters';
import { claimOrder, driveOrder, recordHealth, releaseOrder, settleSuccess } from './orchestrator';
import { reconcileWithdrawalsDue } from '@/lib/withdrawals';
import { refreshBalancesIfDue } from '@/lib/balances';

const db = () => createAdminClient();
const MAX_UNKNOWN_MIN = Number(process.env.PURCHASE_MAX_UNKNOWN_MIN ?? 30);
const MAX_PROCESSING_MIN = Number(process.env.PURCHASE_MAX_PROCESSING_MIN ?? 60);
const NOT_FOUND_GRACE_SEC = 180;
const BACKOFF_SEC = [30, 60, 120, 300, 600, 900];

async function schedule(att: any, seconds?: number) {
  const delay = seconds ?? BACKOFF_SEC[Math.min(att.check_count ?? 0, BACKOFF_SEC.length - 1)];
  await db().from('purchase_attempts').update({
    check_count: (att.check_count ?? 0) + 1, next_check_at: new Date(Date.now() + delay * 1000).toISOString(),
  }).eq('id', att.id);
}

/** Hold the order for a human. Money stays debited; nothing is refunded or rerouted. */
async function flagForReview(orderId: string, why: string) {
  await db().from('vtu_orders').update({ status: 'needs_review', failure_reason: why }).eq('id', orderId).in('status', ['pending', 'processing']);
}

/**
 * Ask the provider what happened to one attempt and act on the answer.
 * This is also what webhooks call: a webhook only says "look again", it is never trusted as the answer.
 */
export async function reconcileAttempt(attemptId: string): Promise<string> {
  const d = db();
  const { data: att } = await d.from('purchase_attempts').select('*').eq('id', attemptId).maybeSingle();
  if (!att || !['submitting', 'processing', 'unknown'].includes(att.status)) return 'closed';
  if (!(await claimOrder(att.order_id, 120))) return 'busy';

  try {
    const ageSec = (Date.now() - new Date(att.submitted_at).getTime()) / 1000;
    const ageMin = ageSec / 60;
    if (att.status === 'submitting' && ageSec < 90) return 'in_flight';

    const adapter = getAdapter(att.provider_code);
    if (!adapter) { await schedule(att, 300); return 'no_adapter'; }

    const expectToken = att.request?.service === 'electricity' && att.request?.variant === 'prepaid';
    const q = await adapter.query({ requestRef: att.request_ref, providerReference: att.provider_reference, expectToken });
    switch (q.state) {
      case 'success':
        await settleSuccess(att.order_id, att.id, q.providerReference ?? att.provider_reference, q.raw, q.details);
        await recordHealth(att.provider_code, true);
        return 'success';

      case 'failed':
        return failAndContinue(att, q.reason, q.raw);

      case 'not_found':
        if (ageSec >= NOT_FOUND_GRACE_SEC) return failAndContinue(att, 'Provider has no record of this request', q.raw);
        await schedule(att, 60);
        return 'not_found_wait';

      case 'processing':
        if (q.providerReference && q.providerReference !== att.provider_reference) {
          await d.from('purchase_attempts').update({ provider_reference: q.providerReference, status: 'processing' }).eq('id', att.id);
        } else if (att.status !== 'processing') {
          await d.from('purchase_attempts').update({ status: 'processing' }).eq('id', att.id);
        }
        if (ageMin > MAX_PROCESSING_MIN) { await flagForReview(att.order_id, `Still processing at ${att.provider_code} after ${MAX_PROCESSING_MIN} min`); }
        await schedule(att);
        return 'processing';

      case 'cannot_verify':
        if (ageMin > MAX_UNKNOWN_MIN) await flagForReview(att.order_id, `Outcome at ${att.provider_code} cannot be verified automatically`);
        await schedule(att, 300);
        return 'cannot_verify';

      case 'error':
        if (ageMin > MAX_UNKNOWN_MIN * 2) await flagForReview(att.order_id, `Could not reach ${att.provider_code} to confirm outcome (${q.reason})`);
        await schedule(att);
        return 'query_error';
    }
  } finally {
    await releaseOrder(att.order_id);
  }
}

/** The provider CONFIRMED this attempt delivered nothing. Only now may the order move on (reroute or refund). */
async function failAndContinue(att: any, reason: string, raw: unknown): Promise<string> {
  const d = db();
  await d.from('purchase_attempts').update({
    status: 'failed', failure_reason: reason, response: raw ?? null, resolved_at: new Date().toISOString(),
  }).eq('id', att.id);
  // An order held for review that is now confirmed failed can resume normal handling.
  await d.from('vtu_orders').update({ status: 'processing' }).eq('id', att.order_id).eq('status', 'needs_review');
  await driveOrder(att.order_id);
  return 'failed_continued';
}

export async function reconcileDue(limit = 25) {
  const d = db();
  const nowIso = new Date().toISOString();
  const { data: due } = await d.from('purchase_attempts').select('id')
    .in('status', ['submitting', 'processing', 'unknown'])
    .or(`next_check_at.is.null,next_check_at.lte.${nowIso}`).order('submitted_at').limit(limit);

  const results: Record<string, number> = {};
  for (const a of due ?? []) {
    let r: string;
    try { r = await reconcileAttempt(a.id); } catch (e) { r = 'exception'; console.error('reconcile', a.id, e); }
    results[r] = (results[r] ?? 0) + 1;
  }

  // Orders that were debited but never got an attempt (e.g. a crash between debit and submit).
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const { data: stuck } = await d.from('vtu_orders').select('id').in('status', ['pending', 'processing']).lt('updated_at', cutoff).limit(limit);
  for (const o of stuck ?? []) {
    if (!(await claimOrder(o.id, 120))) continue;
    try { await driveOrder(o.id); } catch (e) { console.error('drive stuck order', o.id, e); } finally { await releaseOrder(o.id); }
  }
  const withdrawals = await reconcileWithdrawalsDue(limit).catch((e) => { console.error('withdrawal reconcile', e); return null; });
  await refreshBalancesIfDue().catch((e) => console.error('balance refresh', e));
  await d.from('rate_limits').delete().lt('window_start', new Date(Date.now() - 86_400_000).toISOString()).then(() => null, () => null);
  await d.from('app_settings').upsert({ key: 'reconciler', value: { at: new Date().toISOString(), checked: due?.length ?? 0 }, updated_at: new Date().toISOString() }, { onConflict: 'key' }).then(() => null, () => null);
  return { checked: due?.length ?? 0, results, withdrawals };
}
