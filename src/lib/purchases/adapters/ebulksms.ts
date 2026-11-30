import 'server-only';
import { requireEnv } from '@/lib/env';
import { http, jsonHeaders } from '../http';
import type { AttemptRef, CatalogItem, PurchaseAdapter, QueryOutcome, SubmitOutcome, SubmitRequest } from '../types';

const base = () => (process.env.EBULKSMS_BASE_URL ?? 'https://api.ebulksms.com').trim().replace(/\/+$/, '');
const intl = (n: string) => (n.startsWith('0') ? `234${n.slice(1)}` : n);

/**
 * Bulk SMS through EbulkSMS's JSON API (one POST, any number of recipients).
 * Their documentation shows the success response and says an error returns status text with totalsent "0",
 * but does not list the status strings, and there is no documented way to look a send up afterwards.
 * So: only a clear SUCCESS with totalsent above zero counts as sent; totalsent of zero means nothing went out;
 * anything else (including a partial send, a 5xx or a timeout) is held for review. We never resend: a duplicate
 * message to many people cannot be taken back.
 */
export const ebulksms: PurchaseAdapter = {
  code: 'ebulksms',
  label: 'EbulkSMS',
  supports: ['bulk_sms'],
  isConfigured: () => Boolean(process.env.EBULKSMS_USERNAME && process.env.EBULKSMS_API_KEY),
  newRequestRef: () => `crv${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,

  async submit(req: SubmitRequest): Promise<SubmitOutcome> {
    if (req.service !== 'bulk_sms' || !req.sms) {
      return { outcome: 'failed', reason: 'EbulkSMS only handles bulk SMS', retryElsewhere: true, providerFault: false };
    }
    if (req.sms.unicode) {
      // The JSON API shows no encoding option, so special characters could arrive garbled. Let another provider take it.
      return { outcome: 'failed', reason: 'EbulkSMS adapter does not send messages with special characters', retryElsewhere: true, providerFault: false };
    }
    const body = {
      SMS: {
        auth: { username: requireEnv('EBULKSMS_USERNAME'), apikey: requireEnv('EBULKSMS_API_KEY') },
        message: { sender: req.sms.senderId, messagetext: req.sms.message, flash: '0' },
        recipients: { gsm: req.sms.recipients.map((n, i) => ({ msidn: intl(n), msgid: `${req.requestRef}-${i}` })) },
        dndsender: process.env.EBULKSMS_DND === '1' ? '1' : '0', // their documented default is 0
      },
    };
    const r = await http(`${base()}/sendsms.json`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify(body) });
    if (r.kind === 'no_response') return { outcome: 'unknown', reason: `No response (${r.reason})` };
    if (r.status >= 500 || !r.json) return { outcome: 'unknown', reason: `Unusable response (HTTP ${r.status})` };

    const resp = r.json.response;
    if (!resp || typeof resp !== 'object') return { outcome: 'unknown', reason: `Unrecognised response (HTTP ${r.status})` };
    const status = String(resp.status ?? '');
    const sent = Number(resp.totalsent);
    const raw = { status, totalsent: resp.totalsent, cost: resp.cost };

    if (r.status === 200 && status.toUpperCase() === 'SUCCESS' && sent > 0) {
      return sent === req.sms.recipients.length
        ? { outcome: 'success', providerReference: req.requestRef, raw }
        : { outcome: 'unknown', reason: `Only ${sent} of ${req.sms.recipients.length} recipients accepted`, raw }; // partial: a person decides
    }
    if (Number.isFinite(sent) && sent === 0) {
      const input = /SENDER|NUMBER|RECIPIENT|MESSAGE|EMPTY|LENGTH|INVALID_/i.test(status) && !/AUTH|API|USER|CREDIT|BALANCE/i.test(status);
      return { outcome: 'failed', reason: status || 'Nothing was sent', retryElsewhere: !input, providerFault: /AUTH|API|USER|CREDIT|BALANCE|INSUFFICIENT/i.test(status), raw };
    }
    return { outcome: 'unknown', reason: `Ambiguous response "${status}" (sent ${resp.totalsent})`, raw };
  },

  async query(_att: AttemptRef): Promise<QueryOutcome> {
    return { state: 'cannot_verify' };
  },

  async fetchCatalog(): Promise<CatalogItem[]> {
    return []; // SMS cost per segment is entered by hand under Admin > Pricing
  },
};
