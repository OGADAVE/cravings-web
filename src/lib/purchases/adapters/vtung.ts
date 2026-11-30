import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireEnv } from '@/lib/env';
import { http, jsonHeaders, num } from '../http';
import { normalizePlanType, parseSizeMb, parseValidityDays } from '../plan-parse';
import { BETTING_OPERATORS, DISCOS, METER_TYPES } from '../static-catalog';
import type { AttemptRef, CatalogItem, Network, PurchaseAdapter, QueryOutcome, SubmitOutcome, SubmitRequest, VerifyOutcome, VerifyRequest } from '../types';

const base = () => process.env.VTUNG_BASE_URL ?? 'https://api.vtu.ng/v1';
const auth = () => ({ Authorization: `Bearer ${requireEnv('VTUNG_SECRET_KEY')}` });
const SLUG: Record<Network, string> = { mtn: 'mtn', glo: 'glo', airtel: 'airtel', '9mobile': 't2mobile' };

const statusOf = (j: any): 'success' | 'processing' | 'failed' => {
  const v = String(j?.transaction?.status?.value ?? '').toLowerCase();
  if (v === 'completed') return 'success';
  if (v === 'failed' || v === 'refunded' || v === 'cancelled') return 'failed'; // VTU.ng refunds its own wallet on these
  return 'processing';
};

/** Error codes where VTU.ng rejected the call before processing anything. */
const REJECTED: Record<string, { retryElsewhere: boolean; providerFault: boolean }> = {
  insufficient_funds: { retryElsewhere: true, providerFault: true },
  authentication_failed: { retryElsewhere: true, providerFault: true },
  invalid_scope: { retryElsewhere: true, providerFault: true },
  environment_mismatch: { retryElsewhere: true, providerFault: true },
  key_restricted: { retryElsewhere: true, providerFault: true },
  too_many_failed_requests: { retryElsewhere: true, providerFault: true },
  service_unavailable: { retryElsewhere: true, providerFault: true },
  rate_limit_exceeded: { retryElsewhere: true, providerFault: false },
  idempotency_key_required: { retryElsewhere: true, providerFault: false },
  validation_failed: { retryElsewhere: false, providerFault: false },
};

export const vtung: PurchaseAdapter = {
  code: 'vtung',
  label: 'VTU.ng',
  supports: ['airtime', 'data', 'electricity', 'betting'],
  isConfigured: () => Boolean(process.env.VTUNG_SECRET_KEY),
  // The Idempotency-Key. VTU.ng binds it permanently to the first transaction, so a retry can never double-bill.
  newRequestRef: () => crypto.randomUUID(),

  async submit(req: SubmitRequest): Promise<SubmitOutcome> {
    let path: string;
    let body: Record<string, unknown>;
    switch (req.service) {
      case 'airtime': path = 'airtime'; body = { network: SLUG[req.network as Network], phone: req.phone, amount: req.amount }; break;
      case 'data': path = 'data'; body = { network: SLUG[req.network as Network], phone: req.phone, variation_code: req.productCode }; break;
      case 'electricity': path = 'electricity'; body = { disco_slug: req.productCode, meter_number: req.account, meter_type: req.variant, amount: req.amount }; break;
      case 'betting': path = 'bet-funding'; body = { provider: req.productCode, account_id: req.account, amount: req.amount }; break;
      default: return { outcome: 'failed', reason: `VTU.ng does not support ${req.service}`, retryElsewhere: true, providerFault: false };
    }
    const r = await http(`${base()}/bills/${path}`, {
      method: 'POST', headers: { ...jsonHeaders, ...auth(), 'Idempotency-Key': req.requestRef }, body: JSON.stringify(body),
    });
    if (r.kind === 'no_response') return { outcome: 'unknown', reason: `No response (${r.reason})` };
    const j = r.json;
    if (r.status >= 200 && r.status < 300 && j?.transaction) {
      const ref = j.transaction.reference ? String(j.transaction.reference) : undefined;
      const s = statusOf(j);
      if (s === 'success') return { outcome: 'success', providerReference: ref, raw: j };
      if (s === 'failed') return { outcome: 'failed', reason: 'Provider could not fulfil the order', retryElsewhere: true, providerFault: false, raw: j };
      return { outcome: 'processing', providerReference: ref, raw: j };
    }
    const code = String(j?.error?.code ?? '');
    if (code === 'idempotency_request_in_progress') return { outcome: 'processing', raw: j };
    if (r.status < 500 && REJECTED[code]) {
      return { outcome: 'failed', reason: String(j.error.message ?? code), ...REJECTED[code], raw: j };
    }
    return { outcome: 'unknown', reason: `Unrecognised response (HTTP ${r.status}${code ? `, ${code}` : ''})`, raw: j };
  },

  async query(att: AttemptRef): Promise<QueryOutcome> {
    const byRef = Boolean(att.providerReference);
    const url = byRef
      ? `${base()}/transactions/${encodeURIComponent(att.providerReference!)}`
      : `${base()}/transactions/${encodeURIComponent(att.requestRef)}?type=bill_payment`; // lookup by idempotency key
    const r = await http(url, { headers: auth() });
    if (r.kind === 'no_response') return { state: 'error', reason: r.reason };
    if (r.status === 404 && !byRef) return { state: 'not_found', raw: r.json };
    if (r.status === 429 || r.status >= 500 || !r.json) return { state: 'error', reason: `HTTP ${r.status}` };
    if (r.status >= 400) return { state: 'error', reason: String(r.json?.error?.code ?? `HTTP ${r.status}`) };
    const ref = r.json?.transaction?.reference ? String(r.json.transaction.reference) : undefined;
    const s = statusOf(r.json);
    if (s === 'success') {
      const meta = r.json?.transaction?.metadata ?? {};
      const token = meta.electricity_token ? String(meta.electricity_token) : undefined;
      const details = token || meta.electricity_units ? { ...(token ? { token } : {}), ...(meta.electricity_units ? { units: String(meta.electricity_units) } : {}) } : undefined;
      if (att.expectToken && !token) return { state: 'processing', providerReference: ref, raw: r.json };
      return { state: 'success', providerReference: ref, details, raw: r.json };
    }
    if (s === 'failed') return { state: 'failed', reason: 'Provider failed or refunded the order', raw: r.json };
    return { state: 'processing', providerReference: ref, raw: r.json };
  },

  async verify(req: VerifyRequest): Promise<VerifyOutcome> {
    const electricity = req.service === 'electricity';
    const r = await http(`${base()}/bills/${electricity ? 'electricity/verify-meter' : 'bet-funding/verify-account'}`, {
      method: 'POST', headers: { ...jsonHeaders, ...auth() },
      body: JSON.stringify(electricity
        ? { disco_slug: req.productCode, meter_number: req.account, meter_type: req.variant }
        : { provider: req.productCode, account_id: req.account }),
    });
    if (r.kind === 'no_response') return { state: 'unavailable', reason: r.reason };
    const code = String(r.json?.error?.code ?? '');
    if (r.status === 422 || code === 'meter_cannot_vend' || code === 'validation_failed') {
      return { state: 'invalid', reason: String(r.json?.error?.message ?? 'Could not verify this account') };
    }
    if (r.status >= 300 || !r.json) return { state: 'unavailable', reason: `HTTP ${r.status}${code ? `, ${code}` : ''}` };
    if (electricity) {
      const v = r.json.verification ?? {};
      if (!v.customer_name) return { state: 'invalid', reason: 'Meter not recognised' };
      return { state: 'valid', customerName: String(v.customer_name), address: v.address ? String(v.address) : undefined, minAmount: num(v.minimum_purchase_amount) };
    }
    const v = r.json.validation ?? {};
    // The overview does not show this payload's field names, so read the likely ones. Check in the sandbox.
    const name = v.customer_name ?? v.name ?? v.account_name ?? v.username ?? v.customer;
    return { state: 'valid', customerName: name ? String(name) : 'Account verified' };
  },

  async fetchCatalog(): Promise<CatalogItem[]> {
    const items: CatalogItem[] = (Object.keys(SLUG) as Network[]).map((n) => ({
      service: 'airtime', network: n, productCode: SLUG[n], name: `${n.toUpperCase()} airtime`,
    }));
    for (const d of DISCOS) for (const variant of METER_TYPES) {
      items.push({ service: 'electricity', network: d.code, variant, productCode: d.code, name: `${d.name} ${variant}` });
    }
    for (const o of BETTING_OPERATORS) items.push({ service: 'betting', network: o.code, productCode: o.code, name: `${o.name} wallet funding` });
    for (const network of Object.keys(SLUG) as Network[]) {
      const r = await http(`${base()}/bills/data-plans?network=${SLUG[network]}`, { headers: auth() });
      if (r.kind !== 'response' || r.status >= 400) continue;
      // Envelope not shown in the public overview; accept the likely shapes. Verify against the sandbox.
      const list: any[] = r.json?.data ?? r.json?.plans ?? (Array.isArray(r.json) ? r.json : []);
      for (const p of list) {
        const cost = num(p.amount);
        const code = p.variation_code ? String(p.variation_code) : undefined;
        if (!code || cost === undefined) continue;
        const name = String(p.name ?? code);
        items.push({
          service: 'data', network, productCode: code, name, costPrice: cost,
          planType: normalizePlanType(name), sizeMb: parseSizeMb(name), validityDays: parseValidityDays(name), raw: p,
        });
      }
    }
    return items;
  },
};

export function verifyVtungSignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.VTUNG_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const got = header.replace(/^sha256=/i, '');
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}
