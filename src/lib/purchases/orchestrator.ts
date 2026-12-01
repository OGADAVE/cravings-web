import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { ensureWallet, postLedgerEntry } from '@/lib/ledger';
import { newReference } from '@/lib/format';
import { getAdapter } from './adapters';
import { sendAlert } from '@/lib/alerts';
import { requirePin, securitySettings } from '@/lib/pin';
import { InsufficientBalanceError, PurchaseValidationError, ServiceUnavailableError } from './errors';
import { buildQuote, type PurchaseInput } from './quote';
import { selectCandidates, type Candidate } from './routing';
import { operatorName } from './static-catalog';
import type { PurchaseService, SubmitOutcome, SubmitRequest } from './types';

/*
 * MONEY RULES (the whole point of this file). They apply to every service: airtime, data, electricity,
 * betting and bulk SMS.
 *  1. The wallet is debited BEFORE any provider is called, and only if a route exists.
 *  2. Every provider call is preceded by a purchase_attempts row, so a crash can never lose track of a request.
 *  3. A second provider is tried, or the customer is refunded, ONLY when every earlier attempt is `failed`
 *     (the provider confirmed nothing was delivered). An attempt that is submitting / processing / unknown /
 *     success blocks both. This is enforced in driveOrder (reroute) and refundOrder (refund).
 *  4. Refunds and debits go through the idempotent ledger, so retries cannot pay out or charge twice.
 *  5. One worker per order at a time (lock_until).
 */

const db = () => createAdminClient();
const FAILOVER_MAX_AGE_MIN = Number(process.env.PURCHASE_FAILOVER_MAX_AGE_MIN ?? 10);
const OPEN = ['submitting', 'processing', 'unknown', 'success'] as const;

export async function claimOrder(orderId: string, seconds = 120): Promise<boolean> {
  const now = new Date();
  const until = new Date(now.getTime() + seconds * 1000).toISOString();
  const { data } = await db().from('vtu_orders').update({ lock_until: until }).eq('id', orderId)
    .or(`lock_until.is.null,lock_until.lt.${now.toISOString()}`).select('id');
  return (data?.length ?? 0) === 1;
}
export const releaseOrder = (orderId: string) => db().from('vtu_orders').update({ lock_until: null }).eq('id', orderId);

export async function recordHealth(providerCode: string, ok: boolean, reason?: string) {
  const d = db();
  if (ok) {
    await d.from('providers').update({ consecutive_failures: 0, health_status: 'healthy', circuit_open_until: null, last_error: null }).eq('code', providerCode);
    return;
  }
  const { data } = await d.from('providers').select('consecutive_failures').eq('code', providerCode).maybeSingle();
  const failures = (data?.consecutive_failures ?? 0) + 1;
  await d.from('providers').update({
    consecutive_failures: failures,
    last_error: reason ? reason.slice(0, 300) : null, last_error_at: new Date().toISOString(),
    ...(failures >= 3 ? { health_status: 'degraded', circuit_open_until: new Date(Date.now() + 5 * 60_000).toISOString() } : {}),
  }).eq('code', providerCode);
  // Out of funds or rejected credentials need a human now, not at the next dashboard visit.
  if (reason && /(insufficient|balance|fund|credit|auth|credential|api.?key|locked|suspended|whitelist)/i.test(reason)) {
    await sendAlert(`fault:${providerCode}`, `${providerCode} reported a problem that needs you: "${reason.slice(0, 160)}". Orders are being routed to other providers where possible.`);
  }
}

async function notify(userId: string, title: string, body: string) {
  await db().from('notifications').insert({ user_id: userId, type: 'purchase', title, body });
}

const naira = (n: unknown) => `₦${Number(n).toLocaleString('en-NG')}`;

function successMessage(order: any, details: Record<string, any>): [string, string] {
  switch (order.service_type as PurchaseService) {
    case 'electricity':
      return details.token
        ? ['Electricity token ready', `Your token for meter ${order.recipient} is ready. Open the receipt to see it.`]
        : ['Electricity payment complete', `Your payment for meter ${order.recipient} was received.`];
    case 'betting':
      return ['Betting wallet funded', `${naira(details.face_amount ?? order.amount)} was sent to your ${operatorName(String(order.network))} account.`];
    case 'bulk_sms':
      return ['Messages sent', `Your message was sent to ${order.recipient}.`];
    case 'data':
      return ['Data delivered', `${details.plan ?? 'Your data plan'} for ${order.recipient} was delivered.`];
    default:
      return ['Airtime delivered', `${naira(order.amount)} airtime for ${order.recipient} was delivered.`];
  }
}

export async function settleSuccess(orderId: string, attemptId: string, providerReference?: string | null, raw?: unknown, details?: Record<string, unknown>) {
  const d = db();
  const now = new Date().toISOString();
  await d.from('purchase_attempts').update({
    status: 'success', provider_reference: providerReference ?? null, response: raw ?? null, resolved_at: now,
  }).eq('id', attemptId);

  const { data: current } = await d.from('vtu_orders').select('details').eq('id', orderId).maybeSingle();
  const merged = { ...(current?.details ?? {}), ...(details ?? {}) };
  const { data: order } = await d.from('vtu_orders')
    .update({ status: 'success', provider_reference: providerReference ?? null, failure_reason: null, details: merged })
    .eq('id', orderId).in('status', ['pending', 'processing', 'needs_review']).select('*').maybeSingle();
  if (!order) return;
  await d.from('transactions').update({ status: 'success', completed_at: now, provider: order.provider }).eq('id', order.transaction_id);
  const [title, body] = successMessage(order, merged);
  await notify(order.user_id, title, body);
}

/** Refund the customer. Refuses unless every attempt is confirmed failed (rule 3). */
export async function refundOrder(orderId: string, reason: string) {
  const d = db();
  const { data: order } = await d.from('vtu_orders').select('*').eq('id', orderId).single();
  if (!order || order.status === 'failed') return;
  if (order.status === 'success') throw new Error('Refund refused: order already succeeded');

  const { data: attempts } = await d.from('purchase_attempts').select('id, status').eq('order_id', orderId);
  const blocking = (attempts ?? []).filter((a) => (OPEN as readonly string[]).includes(a.status));
  if (blocking.length) throw new Error(`Refund refused: ${blocking.length} attempt(s) not confirmed failed`);

  const walletId = await ensureWallet(order.user_id, 'NGN');
  await postLedgerEntry({
    walletId, direction: 'credit', amount: Number(order.amount), referenceType: 'vtu_refund', referenceId: order.id,
    memo: `Refund: ${order.service_type} order could not be completed`,
  });
  const now = new Date().toISOString();
  await d.from('vtu_orders').update({ status: 'failed', failure_reason: reason }).eq('id', orderId);
  await d.from('transactions').update({ status: 'failed', failure_reason: reason, completed_at: now }).eq('id', order.transaction_id);
  const label = String(order.service_type).replace('_', ' ');
  await notify(order.user_id, 'Order refunded', `We could not complete your ${label} order. ${naira(order.amount)} was returned to your wallet.`);
}

function buildRequest(order: any, cand: Candidate, requestRef: string): SubmitRequest {
  const det = (order.details ?? {}) as Record<string, any>;
  const service = order.service_type as PurchaseService;
  return {
    service,
    network: String(order.network ?? 'any'),
    variant: det.meter_type,
    phone: service === 'electricity' ? String(det.contact_phone ?? '') : String(order.recipient),
    account: det.meter_number ?? det.account_id,
    customerName: det.customer_name,
    amount: service === 'electricity' || service === 'betting' ? Number(det.face_amount) : Number(order.amount),
    productCode: cand.productCode,
    requestRef,
    sms: service === 'bulk_sms'
      ? { senderId: String(det.sender_id), message: String(det.message), recipients: det.recipients as string[], unicode: Boolean(det.unicode) }
      : undefined,
  };
}

/** Send one attempt to one provider. Returns 'retry' only after a CONFIRMED failure that another provider may fix. */
async function runAttempt(order: any, cand: Candidate, attemptNo: number): Promise<'done' | 'retry'> {
  const d = db();
  const adapter = getAdapter(cand.providerCode);
  if (!adapter) return 'retry'; // no credentials: nothing was sent, safe to try the next one
  const requestRef = adapter.newRequestRef();
  const req = buildRequest(order, cand, requestRef);

  // Rule 2: record first. If this insert fails we do NOT send. (No message text, numbers or tokens are logged here.)
  const { data: att, error } = await d.from('purchase_attempts').insert({
    order_id: order.id, provider_code: cand.providerCode, attempt_no: attemptNo, request_ref: requestRef,
    status: 'submitting', cost: cand.cost,
    request: { service: order.service_type, network: order.network, variant: req.variant ?? null, amount: req.amount ?? null, productCode: cand.productCode },
  }).select('*').single();
  if (error || !att) throw new Error(`Could not record attempt: ${error?.message}`);
  await d.from('vtu_orders').update({ provider: cand.providerCode, cost: cand.cost, status: 'processing' }).eq('id', order.id);

  let result: SubmitOutcome;
  try {
    result = await adapter.submit(req);
  } catch (e) {
    result = { outcome: 'unknown', reason: `Adapter error: ${e instanceof Error ? e.message : 'unknown'}` };
  }

  const soon = new Date(Date.now() + 30_000).toISOString();
  switch (result.outcome) {
    case 'success':
      await settleSuccess(order.id, att.id, result.providerReference, result.raw, result.details);
      await recordHealth(cand.providerCode, true);
      return 'done';
    case 'processing':
      await d.from('purchase_attempts').update({
        status: 'processing', provider_reference: result.providerReference ?? null, response: result.raw ?? null, next_check_at: soon,
      }).eq('id', att.id);
      return 'done'; // wait. Never reroute while processing.
    case 'unknown':
      await d.from('purchase_attempts').update({
        status: 'unknown', provider_reference: result.providerReference ?? null, failure_reason: result.reason,
        response: result.raw ?? null, next_check_at: soon,
      }).eq('id', att.id);
      if (/^No response/.test(result.reason)) await recordHealth(cand.providerCode, false, result.reason);
      return 'done'; // verify first. Never reroute while unknown.
    case 'failed': {
      await d.from('purchase_attempts').update({
        status: 'failed', failure_reason: result.reason, response: result.raw ?? null, resolved_at: new Date().toISOString(),
      }).eq('id', att.id);
      if (result.providerFault) await recordHealth(cand.providerCode, false, result.reason);
      if (!result.retryElsewhere) {
        await refundOrder(order.id, result.reason);
        return 'done';
      }
      return 'retry';
    }
  }
}

const routingArgs = (order: any) => {
  const det = (order.details ?? {}) as Record<string, any>;
  return {
    service: order.service_type as PurchaseService,
    scope: String(order.network ?? 'any'),
    variant: (det.meter_type as string | undefined) ?? '',
    price: Number(order.amount),
    faceAmount: det.face_amount !== undefined ? Number(det.face_amount) : undefined,
    units: det.units !== undefined ? Number(det.units) : undefined,
    dataPlanId: order.data_plan_id as string | null,
    onlyProviders: Array.isArray(det.sender_providers) ? (det.sender_providers as string[]) : undefined,
  };
};

/** Advance an order one step: submit the next attempt, or refund. Caller must hold the order lock. */
export async function driveOrder(orderId: string): Promise<void> {
  const d = db();
  for (let guard = 0; guard < 6; guard++) {
    const { data: order } = await d.from('vtu_orders').select('*').eq('id', orderId).single();
    if (!order || !['pending', 'processing'].includes(order.status)) return;

    const { data: attemptRows } = await d.from('purchase_attempts').select('*').eq('order_id', orderId).order('attempt_no');
    const attempts = attemptRows ?? [];
    if (attempts.some((a) => (OPEN as readonly string[]).includes(a.status))) return; // rule 3

    const ageMin = (Date.now() - new Date(order.created_at).getTime()) / 60_000;
    if (attempts.length > 0 && ageMin > FAILOVER_MAX_AGE_MIN) {
      await refundOrder(orderId, 'Providers could not complete the order in time');
      return;
    }

    let candidates: Candidate[] = [];
    try {
      candidates = await selectCandidates({ ...routingArgs(order), exclude: attempts.map((a) => a.provider_code), attemptsSoFar: attempts.length });
    } catch (e) {
      if (!(e instanceof ServiceUnavailableError)) throw e;
    }
    if (candidates.length === 0) {
      const last = attempts[attempts.length - 1]?.failure_reason;
      await refundOrder(orderId, last ?? 'No provider available');
      return;
    }
    if ((await runAttempt(order, candidates[0], attempts.length + 1)) === 'done') return;
  }
}

export async function startPurchase(userId: string, input: PurchaseInput, idempotencyKey: string, pin?: string | null): Promise<{ orderId: string; status: string }> {
  const d = db();

  // Replay: same key from the same user returns the same order, never a second purchase.
  const existing = await d.from('vtu_orders').select('id, status').eq('user_id', userId).eq('idempotency_key', idempotencyKey).maybeSingle();
  if (existing.data) return { orderId: existing.data.id, status: existing.data.status };

  const { data: profile } = await d.from('profiles').select('is_suspended').eq('id', userId).maybeSingle();
  if (!profile) throw new PurchaseValidationError('Account not found.');
  if (profile.is_suspended) throw new PurchaseValidationError('This account is suspended. Contact support.');

  const quote = await buildQuote(userId, input);

  // Large purchases ask for the transaction PIN. Nothing has been charged or recorded yet, so a retry with the PIN is safe.
  if (quote.price >= (await securitySettings()).purchaseThreshold) await requirePin(userId, pin);

  // Rule 1: no route, no charge.
  const routes = await selectCandidates({
    service: quote.service, scope: quote.scope, variant: quote.variant, price: quote.price,
    faceAmount: quote.faceAmount, units: quote.units, dataPlanId: quote.dataPlanId,
    onlyProviders: Array.isArray(quote.details.sender_providers) ? (quote.details.sender_providers as string[]) : undefined,
  });
  if (routes.length === 0) throw new ServiceUnavailableError();

  const reference = newReference('CRV-VTU');
  const tx = await d.from('transactions').insert({
    user_id: userId, type: quote.service, status: 'pending', amount: quote.price, currency: 'NGN', reference,
    service_category: quote.service, idempotency_key: idempotencyKey,
  }).select('id').single();
  if (tx.error?.code === '23505') {
    const again = await d.from('vtu_orders').select('id, status').eq('user_id', userId).eq('idempotency_key', idempotencyKey).maybeSingle();
    if (again.data) return { orderId: again.data.id, status: again.data.status };
  }
  if (tx.error || !tx.data) throw new Error('Could not create transaction');

  const ord = await d.from('vtu_orders').insert({
    user_id: userId, transaction_id: tx.data.id, service_type: quote.service, provider: routes[0].providerCode,
    recipient: quote.recipient, amount: quote.price, status: 'pending', network: quote.scope, data_plan_id: quote.dataPlanId,
    details: quote.details, idempotency_key: idempotencyKey,
  }).select('*').single();
  if (ord.error || !ord.data) {
    await d.from('transactions').update({ status: 'failed', failure_reason: 'Order could not be created' }).eq('id', tx.data.id);
    throw new Error('Could not create order');
  }
  const order = ord.data;

  try {
    const walletId = await ensureWallet(userId, 'NGN');
    await postLedgerEntry({
      walletId, direction: 'debit', amount: quote.price, referenceType: 'vtu_purchase', referenceId: order.id,
      memo: `${quote.service} ${quote.recipient}`,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    await d.from('vtu_orders').update({ status: 'failed', failure_reason: msg }).eq('id', order.id);
    await d.from('transactions').update({ status: 'failed', failure_reason: msg }).eq('id', tx.data.id);
    if (/insufficient/i.test(msg)) throw new InsufficientBalanceError();
    throw e;
  }
  await d.from('vtu_orders').update({ status: 'processing' }).eq('id', order.id);

  if (await claimOrder(order.id, 120)) {
    try {
      await driveOrder(order.id);
    } catch (e) {
      console.error('driveOrder failed; reconciler will pick it up', order.id, e);
    } finally {
      await releaseOrder(order.id);
    }
  }
  const { data: final } = await d.from('vtu_orders').select('status').eq('id', order.id).single();
  return { orderId: order.id, status: final?.status ?? 'processing' };
}
