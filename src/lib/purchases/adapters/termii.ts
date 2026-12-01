import 'server-only';
import { requireEnv } from '@/lib/env';
import { http, jsonHeaders } from '../http';
import type { AttemptRef, CatalogItem, PurchaseAdapter, QueryOutcome, SubmitOutcome, SubmitRequest } from '../types';

// Termii gives each account its own host (for example https://v3.api.termii.com). Accept it with or without /api.
const base = () => {
  const b = (process.env.TERMII_BASE_URL ?? 'https://api.ng.termii.com').trim().replace(/\/+$/, '');
  return b.endsWith('/api') ? b : `${b}/api`;
};
const apiKey = () => requireEnv('TERMII_API_KEY');
const intl = (n: string) => (n.startsWith('0') ? `234${n.slice(1)}` : n);

/**
 * Bulk SMS through Termii (up to 100 recipients per request).
 * Termii has no idempotency key and no lookup by our own reference, so if an answer is lost we cannot tell
 * whether the messages went out. query() therefore says cannot_verify and the campaign is held for review.
 * We never resend: a duplicate SMS to 100 people cannot be taken back.
 */
export const termii: PurchaseAdapter = {
  code: 'termii',
  label: 'Termii',
  supports: ['bulk_sms'],
  isConfigured: () => Boolean(process.env.TERMII_API_KEY),
  senderIdSync: true,
  newRequestRef: () => `crv${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`,

  async submit(req: SubmitRequest): Promise<SubmitOutcome> {
    if (req.service !== 'bulk_sms' || !req.sms) {
      return { outcome: 'failed', reason: 'Termii only handles bulk SMS', retryElsewhere: true, providerFault: false };
    }
    const r = await http(`${base()}/sms/send/bulk`, {
      method: 'POST', headers: jsonHeaders,
      body: JSON.stringify({
        api_key: apiKey(), to: req.sms.recipients.map(intl), from: req.sms.senderId, sms: req.sms.message,
        type: req.sms.unicode ? 'unicode' : 'plain', channel: process.env.TERMII_CHANNEL ?? 'dnd',
      }),
    });
    if (r.kind === 'no_response') return { outcome: 'unknown', reason: `No response (${r.reason})` };
    if (r.status >= 500 || !r.json) return { outcome: 'unknown', reason: `Unusable response (HTTP ${r.status})` };

    if (r.status === 200 && String(r.json.code ?? '').toLowerCase() === 'ok') {
      const id = r.json.message_id ?? r.json.message_id_str;
      return { outcome: 'success', providerReference: id ? String(id) : undefined, raw: { code: r.json.code, message: r.json.message } };
    }
    if (r.status >= 400 && r.status < 500) {
      const message = String(r.json.message ?? '');
      const auth = r.status === 401 || r.status === 403 || /api.?key|unauthor/i.test(message);
      const funds = /balance|insufficient|fund/i.test(message);
      const input = !auth && !funds && /sender|invalid|phone|number|empty|length|not.*(found|approved|active)/i.test(message);
      return { outcome: 'failed', reason: message || `Rejected (HTTP ${r.status})`, retryElsewhere: !input, providerFault: auth || funds, raw: { message } };
    }
    return { outcome: 'unknown', reason: `Ambiguous response (HTTP ${r.status})` };
  },

  async getBalance() {
    const r = await http(`${base()}/get-balance?api_key=${encodeURIComponent(apiKey())}`, {}, 10_000);
    const amount = r.kind === 'response' && r.status === 200 ? Number(r.json?.balance) : NaN;
    return Number.isFinite(amount) ? { amount, currency: String(r.kind === 'response' ? r.json?.currency ?? 'NGN' : 'NGN') } : null;
  },

  async query(_att: AttemptRef): Promise<QueryOutcome> {
    return { state: 'cannot_verify' };
  },

  async fetchCatalog(): Promise<CatalogItem[]> {
    return []; // SMS cost per segment is entered by hand under Admin > Pricing
  },
};

export type SenderIdStatus = 'approved' | 'rejected' | 'pending';

/** All sender IDs on the Termii account with their approval state. */
export async function listTermiiSenderIds(): Promise<{ senderId: string; status: SenderIdStatus }[]> {
  const out: { senderId: string; status: SenderIdStatus }[] = [];
  for (let page = 0; page < 20; page++) {
    const r = await http(`${base()}/sender-id?api_key=${encodeURIComponent(apiKey())}&page=${page}`);
    if (r.kind !== 'response' || r.status >= 400) throw new Error(`Termii sender ID list failed (${r.kind === 'response' ? r.status : r.reason})`);
    const rows: any[] = r.json?.content ?? r.json?.data ?? [];
    for (const row of rows) {
      const name = String(row.sender_id ?? row.senderId ?? '');
      const s = String(row.status ?? '').toLowerCase();
      if (!name) continue;
      out.push({ senderId: name, status: /active|approv/.test(s) ? 'approved' : /block|reject|declin|unapprov/.test(s) ? 'rejected' : 'pending' });
    }
    if (rows.length === 0 || page + 1 >= Number(r.json?.totalPages ?? r.json?.last_page ?? 1)) break;
  }
  return out;
}

export async function requestTermiiSenderId(senderId: string, useCase: string, company: string): Promise<{ ok: boolean; error?: string }> {
  const r = await http(`${base()}/sender-id/request`, {
    method: 'POST', headers: jsonHeaders,
    body: JSON.stringify({ api_key: apiKey(), sender_id: senderId, usecase: useCase, company }),
  });
  if (r.kind === 'no_response') return { ok: false, error: r.reason };
  if (r.status >= 200 && r.status < 300) return { ok: true };
  return { ok: false, error: String(r.json?.message ?? `HTTP ${r.status}`) };
}
