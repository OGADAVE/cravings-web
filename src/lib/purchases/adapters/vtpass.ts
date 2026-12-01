import 'server-only';
import { requireEnv } from '@/lib/env';
import { http, jsonHeaders, num } from '../http';
import { normalizePlanType, parseSizeMb, parseValidityDays, toNetwork } from '../plan-parse';
import { METER_TYPES, VTPASS_DISCO, DISCOS } from '../static-catalog';
import type { AttemptRef, CatalogItem, Network, PurchaseAdapter, QueryOutcome, SubmitOutcome, SubmitRequest, VerifyOutcome, VerifyRequest } from '../types';

const base = () => process.env.VTPASS_BASE_URL ?? 'https://vtpass.com/api';
const postHeaders = () => ({ ...jsonHeaders, 'api-key': requireEnv('VTPASS_API_KEY'), 'secret-key': requireEnv('VTPASS_SECRET_KEY') });
const getHeaders = () => ({ 'api-key': requireEnv('VTPASS_API_KEY'), 'public-key': requireEnv('VTPASS_PUBLIC_KEY') });

const AIRTIME_IDS: Record<Network, string> = { mtn: 'mtn', glo: 'glo', airtel: 'airtel', '9mobile': 'etisalat' };
const DATA_SERVICE_IDS = ['mtn-data', 'glo-data', 'airtel-data', 'etisalat-data'];

function lagosStamp(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${g('year')}${g('month')}${g('day')}${g('hour')}${g('minute')}`;
}

/**
 * Response codes we are CERTAIN mean "nothing was delivered". Anything not listed here and not
 * "000 delivered" is never treated as a failure: it stays pending/unknown and is verified by requery.
 * Taken from VTpass's response-code list; re-check against the sandbox before going live.
 */
const DEFINITE_FAILURE: Record<string, { reason: string; retryElsewhere: boolean; providerFault: boolean }> = {
  '016': { reason: 'Transaction failed', retryElsewhere: true, providerFault: false },
  '040': { reason: 'Transaction reversed', retryElsewhere: true, providerFault: false },
  '018': { reason: 'Merchant wallet balance too low', retryElsewhere: true, providerFault: true },
  '010': { reason: 'Unknown variation code', retryElsewhere: true, providerFault: false },
  '012': { reason: 'Product does not exist', retryElsewhere: true, providerFault: false },
  '013': { reason: 'Amount below minimum', retryElsewhere: true, providerFault: false },
  '017': { reason: 'Amount above maximum', retryElsewhere: true, providerFault: false },
  '011': { reason: 'Invalid request arguments', retryElsewhere: false, providerFault: false },
  '021': { reason: 'Merchant account locked', retryElsewhere: true, providerFault: true },
  '022': { reason: 'Merchant account suspended', retryElsewhere: true, providerFault: true },
  '023': { reason: 'API access not enabled', retryElsewhere: true, providerFault: true },
  '024': { reason: 'Merchant account inactive', retryElsewhere: true, providerFault: true },
  '027': { reason: 'Server IP not whitelisted', retryElsewhere: true, providerFault: true },
  '087': { reason: 'Invalid credentials', retryElsewhere: true, providerFault: true },
  '034': { reason: 'Service suspended', retryElsewhere: true, providerFault: true },
  '035': { reason: 'Service inactive', retryElsewhere: true, providerFault: true },
};


/** Electricity delivery data. VTpass returns these beside `content`; accept either place. */
function electricityDetails(json: any): Record<string, unknown> | undefined {
  const src = { ...(json?.content ?? {}), ...(json ?? {}) };
  const raw = String(src.Token ?? src.purchased_code ?? '');
  const m = raw.match(/\d[\d\s-]{6,}\d/);
  const token = m ? m[0].replace(/[\s-]+/g, ' ').trim() : undefined;
  const units = src.PurchasedUnits ?? undefined;
  if (!token && units === undefined) return undefined;
  return { ...(token ? { token } : {}), ...(units !== undefined ? { units: String(units) } : {}), ...(src.ReceiptNumber ? { receipt: String(src.ReceiptNumber) } : {}) };
}

function txState(json: any): 'success' | 'failed' | 'processing' {
  const s = String(json?.content?.transactions?.status ?? '').toLowerCase();
  if (s === 'delivered') return 'success';
  if (s === 'failed' || s === 'reversed') return 'failed';
  return 'processing'; // pending / initiated / processing / anything else
}

export const vtpass: PurchaseAdapter = {
  code: 'vtpass',
  label: 'VTpass',
  supports: ['airtime', 'data', 'electricity'],
  isConfigured: () => Boolean(process.env.VTPASS_API_KEY && process.env.VTPASS_SECRET_KEY && process.env.VTPASS_PUBLIC_KEY),
  newRequestRef: () => lagosStamp() + crypto.randomUUID().replace(/-/g, '').slice(0, 14),

  async submit(req: SubmitRequest): Promise<SubmitOutcome> {
    let body: Record<string, unknown>;
    if (req.service === 'airtime') {
      body = { request_id: req.requestRef, serviceID: req.productCode, amount: req.amount, phone: req.phone };
    } else if (req.service === 'electricity') {
      body = { request_id: req.requestRef, serviceID: req.productCode, billersCode: req.account, variation_code: req.variant, amount: req.amount, phone: req.phone };
    } else if (req.service === 'data') {
      const [serviceID, variation] = req.productCode.split(':'); // stored as "<serviceID>:<variation_code>"
      body = { request_id: req.requestRef, serviceID, billersCode: req.phone, variation_code: variation, phone: req.phone };
    } else {
      return { outcome: 'failed', reason: `VTpass does not support ${req.service}`, retryElsewhere: true, providerFault: false };
    }
    const r = await http(`${base()}/pay`, { method: 'POST', headers: postHeaders(), body: JSON.stringify(body) });
    if (r.kind === 'no_response') return { outcome: 'unknown', reason: `No response (${r.reason})` };
    if (r.status >= 500 || !r.json) return { outcome: 'unknown', reason: `Unusable response (HTTP ${r.status})` };

    const code = String(r.json.code ?? '');
    const ref = r.json?.content?.transactions?.transactionId ? String(r.json.content.transactions.transactionId) : undefined;
    if (code === '000') {
      const s = txState(r.json);
      if (s === 'success') {
        if (req.service === 'electricity') {
          const details = electricityDetails(r.json);
          // A prepaid purchase without its token is not finished from the customer's point of view: keep checking.
          if (req.variant === 'prepaid' && !details?.token) return { outcome: 'processing', providerReference: ref, raw: r.json };
          return { outcome: 'success', providerReference: ref, details, raw: r.json };
        }
        return { outcome: 'success', providerReference: ref, raw: r.json };
      }
      if (s === 'failed') return { outcome: 'failed', reason: 'Transaction failed', retryElsewhere: true, providerFault: false, raw: r.json };
      return { outcome: 'processing', providerReference: ref, raw: r.json };
    }
    if (code === '099' || code === '014') return { outcome: 'processing', providerReference: ref, raw: r.json }; // 014 = request id already received
    const f = DEFINITE_FAILURE[code];
    if (f) return { outcome: 'failed', ...f, raw: r.json };
    return { outcome: 'unknown', reason: `Unrecognised response code ${code || 'none'}`, raw: r.json };
  },

  async query(att: AttemptRef): Promise<QueryOutcome> {
    const r = await http(`${base()}/requery`, { method: 'POST', headers: postHeaders(), body: JSON.stringify({ request_id: att.requestRef }) });
    if (r.kind === 'no_response') return { state: 'error', reason: r.reason };
    if (r.status >= 500 || !r.json) return { state: 'error', reason: `HTTP ${r.status}` };
    const code = String(r.json.code ?? '');
    const ref = r.json?.content?.transactions?.transactionId ? String(r.json.content.transactions.transactionId) : undefined;
    if (code === '000') {
      const s = txState(r.json);
      if (s === 'success') {
        const details = electricityDetails(r.json);
        if (att.expectToken && !details?.token) return { state: 'processing', providerReference: ref, raw: r.json };
        return { state: 'success', providerReference: ref, details, raw: r.json };
      }
      if (s === 'failed') return { state: 'failed', reason: 'Transaction failed or reversed', raw: r.json };
      return { state: 'processing', providerReference: ref, raw: r.json };
    }
    if (code === '099') return { state: 'processing', raw: r.json };
    if (DEFINITE_FAILURE[code]) return { state: 'failed', reason: DEFINITE_FAILURE[code].reason, raw: r.json };
    // TODO(sandbox): once VTpass's "no such request_id" requery response is confirmed with the
    // 400000000000 / 300000000000 test numbers, map it to { state: 'not_found' } here. Until then an
    // unrecognised answer is never read as "not received", so a lost request is held for review, never re-sent.
    return { state: 'error', reason: `Unrecognised requery code ${code || 'none'}` };
  },

  async getBalance() {
    // Their wallet balance endpoint; if the shape differs the reading is simply shown as unavailable.
    const r = await http(`${base()}/balance`, { headers: getHeaders() }, 10_000);
    const amount = r.kind === 'response' && r.status === 200 ? Number(r.json?.contents?.balance) : NaN;
    return Number.isFinite(amount) ? { amount, currency: 'NGN' } : null;
  },

  async verify(req: VerifyRequest): Promise<VerifyOutcome> {
    if (req.service !== 'electricity') return { state: 'unavailable', reason: 'VTpass does not verify this service' };
    const r = await http(`${base()}/merchant-verify`, {
      method: 'POST', headers: postHeaders(),
      body: JSON.stringify({ serviceID: req.productCode, billersCode: req.account, type: req.variant }),
    });
    if (r.kind === 'no_response') return { state: 'unavailable', reason: r.reason };
    if (r.status >= 500 || !r.json) return { state: 'unavailable', reason: `HTTP ${r.status}` };
    const code = String(r.json.code ?? '');
    const c = r.json.content ?? {};
    if (code === '000' && c.Customer_Name && !c.error) {
      return { state: 'valid', customerName: String(c.Customer_Name), address: c.Address ? String(c.Address) : undefined, minAmount: num(c.Min_Purchase_Amount) };
    }
    if (code === '000' && c.error) return { state: 'invalid', reason: String(c.error) };
    const f = DEFINITE_FAILURE[code];
    if (f && !f.providerFault) return { state: 'invalid', reason: f.reason };
    return { state: 'unavailable', reason: `Unrecognised verify response ${code || 'none'}` };
  },

  async fetchCatalog(): Promise<CatalogItem[]> {
    const items: CatalogItem[] = (Object.keys(AIRTIME_IDS) as Network[]).map((n) => ({
      service: 'airtime', network: n, productCode: AIRTIME_IDS[n], name: `${n.toUpperCase()} airtime`,
    }));
    for (const d of DISCOS) {
      for (const variant of METER_TYPES) {
        items.push({ service: 'electricity', network: d.code, variant, productCode: VTPASS_DISCO[d.code], name: `${d.name} ${variant}` });
      }
    }
    for (const serviceID of DATA_SERVICE_IDS) {
      const r = await http(`${base()}/service-variations?serviceID=${serviceID}`, { headers: getHeaders() });
      if (r.kind !== 'response' || r.status >= 400) continue;
      const list: any[] = r.json?.content?.variations ?? r.json?.content?.varations ?? []; // VTpass has used both spellings
      const network = toNetwork(serviceID);
      if (!network) continue;
      for (const v of list) {
        const cost = num(v.variation_amount);
        const name = String(v.name ?? v.variation_code);
        if (!v.variation_code || cost === undefined) continue;
        items.push({
          service: 'data', network, productCode: `${serviceID}:${v.variation_code}`, name, costPrice: cost,
          planType: normalizePlanType(name), sizeMb: parseSizeMb(name), validityDays: parseValidityDays(name), raw: v,
        });
      }
    }
    return items;
  },
};

