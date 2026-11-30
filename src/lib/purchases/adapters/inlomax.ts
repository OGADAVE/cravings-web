import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireEnv } from '@/lib/env';
import { http, jsonHeaders, num } from '../http';
import { normalizePlanType, parseSizeMb, parseValidityDays, toNetwork } from '../plan-parse';
import type { AttemptRef, CatalogItem, PurchaseAdapter, QueryOutcome, SubmitOutcome, SubmitRequest } from '../types';

const base = () => process.env.INLOMAX_BASE_URL ?? 'https://inlomax.com/api';
const headers = () => ({ ...jsonHeaders, Authorization: `Token ${requireEnv('INLOMAX_API_KEY')}` });

/**
 * IMPORTANT LIMITATION: Inlomax's status endpoint and webhook are keyed by ITS reference, which we only
 * learn from a successful response. If a response is lost we cannot look the request up, so
 * query() returns cannot_verify and the order is held for human review. It is never re-sent elsewhere.
 * (Ask Inlomax support whether /transaction also accepts your request-id; if so, use it here.)
 */
export const inlomax: PurchaseAdapter = {
  code: 'inlomax',
  label: 'Inlomax',
  supports: ['airtime', 'data'],
  isConfigured: () => Boolean(process.env.INLOMAX_API_KEY),
  newRequestRef: () => `crv${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`,

  async submit(req: SubmitRequest): Promise<SubmitOutcome> {
    if (req.service !== 'airtime' && req.service !== 'data') {
      return { outcome: 'failed', reason: `Inlomax adapter does not support ${req.service}`, retryElsewhere: true, providerFault: false };
    }
    const isAirtime = req.service === 'airtime';
    const body = isAirtime
      ? { serviceID: req.productCode, amount: req.amount, mobileNumber: req.phone, 'request-id': req.requestRef }
      : { serviceID: req.productCode, mobileNumber: req.phone, 'request-id': req.requestRef };
    const r = await http(`${base()}/${isAirtime ? 'airtime' : 'data'}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
    if (r.kind === 'no_response') return { outcome: 'unknown', reason: `No response (${r.reason})` };
    const j = r.json;
    if (!j) return { outcome: 'unknown', reason: `Unusable response (HTTP ${r.status})` };

    const top = String(j.status ?? '').toLowerCase();
    const inner = String(j.data?.status ?? '').toLowerCase();
    const ref: string | undefined = j.data?.reference ? String(j.data.reference) : undefined;
    const message = String(j.message ?? '');

    if (r.status >= 200 && r.status < 300 && top === 'success') {
      if (inner === '' || inner === 'success') return { outcome: 'success', providerReference: ref, raw: j };
      if (/pend|process|queue/.test(inner)) return { outcome: 'processing', providerReference: ref, raw: j };
    }
    // Definite failure only when the request was rejected (HTTP 4xx) before any reference was issued.
    if (r.status >= 400 && r.status < 500 && !ref) {
      const authProblem = r.status === 401 || r.status === 403;
      const fundsProblem = /insufficient|balance|fund/i.test(message);
      const inputProblem = !authProblem && !fundsProblem && /invalid|number|amount|network|not found/i.test(message);
      return {
        outcome: 'failed', reason: message || `Rejected (HTTP ${r.status})`,
        retryElsewhere: !inputProblem, providerFault: authProblem || fundsProblem, raw: j,
      };
    }
    // Anything else (including a 200 that says "failed", which is not documented) is ambiguous.
    return ref
      ? { outcome: 'processing', providerReference: ref, raw: j }
      : { outcome: 'unknown', reason: `Ambiguous response (HTTP ${r.status}, status "${top}")`, raw: j };
  },

  async query(att: AttemptRef): Promise<QueryOutcome> {
    if (!att.providerReference) return { state: 'cannot_verify' };
    const r = await http(`${base()}/transaction`, { method: 'POST', headers: headers(), body: JSON.stringify({ reference: att.providerReference }) });
    if (r.kind === 'no_response') return { state: 'error', reason: r.reason };
    if (r.status >= 500 || !r.json) return { state: 'error', reason: `HTTP ${r.status}` };
    const s = String(r.json.data?.status ?? r.json.status ?? '').toLowerCase();
    if (s === 'success') return { state: 'success', providerReference: att.providerReference, raw: r.json };
    if (/fail|refund|revers/.test(s)) return { state: 'failed', reason: String(r.json.message ?? s), raw: r.json };
    return { state: 'processing', providerReference: att.providerReference, raw: r.json };
  },

  async fetchCatalog(): Promise<CatalogItem[]> {
    const r = await http(`${base()}/services`, { headers: headers() });
    if (r.kind !== 'response' || r.status >= 400 || !r.json?.data) throw new Error('Inlomax catalog fetch failed');
    const items: CatalogItem[] = [];
    for (const a of r.json.data.airtime ?? []) {
      const network = toNetwork(String(a.network));
      if (!network) continue;
      items.push({ service: 'airtime', network, productCode: String(a.serviceID), name: `${a.network} airtime`, discountPercent: num(a.discount), raw: a });
    }
    for (const d of r.json.data.dataPlans ?? []) {
      const network = toNetwork(String(d.network));
      const cost = num(d.amount);
      if (!network || cost === undefined) continue;
      const label = `${d.network} ${d.dataPlan} ${d.dataType ?? ''} ${d.validity ?? ''}`.trim();
      items.push({
        service: 'data', network, productCode: String(d.serviceID), name: label, costPrice: cost,
        planType: normalizePlanType(String(d.dataType ?? '')), sizeMb: parseSizeMb(String(d.dataPlan ?? '')),
        validityDays: parseValidityDays(String(d.validity ?? '')), raw: d,
      });
    }
    return items;
  },
};

export function verifyInlomaxSignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.INLOMAX_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}
