import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireEnv } from '@/lib/env';

const BASE = 'https://api.paystack.co';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${requireEnv('PAYSTACK_SECRET_KEY')}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || !json) throw new Error(`Paystack request failed (${res.status})`);
  return json;
}

export type PaystackVerifyData = {
  id: number;
  status: string; // success | failed | abandoned | ongoing | pending | processing | queued | reversed
  reference: string;
  amount: number; // kobo
  currency: string;
  channel?: string;
  fees?: number; // kobo
};

export async function initializeTransaction(args: {
  email: string;
  amountKobo: number;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}) {
  const res = await call<{ status: boolean; data: { authorization_url: string; reference: string } }>(
    '/transaction/initialize',
    {
      method: 'POST',
      body: JSON.stringify({
        email: args.email,
        amount: args.amountKobo,
        reference: args.reference,
        callback_url: args.callbackUrl,
        currency: 'NGN',
        metadata: args.metadata,
      }),
    },
  );
  if (!res.status) throw new Error('Paystack could not start the payment');
  return res.data;
}

export async function verifyTransaction(reference: string) {
  const res = await call<{ status: boolean; data: PaystackVerifyData }>(
    `/transaction/verify/${encodeURIComponent(reference)}`,
  );
  return res.data;
}

export function isValidWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = createHmac('sha512', requireEnv('PAYSTACK_SECRET_KEY')).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------------------------
// Bank transfers (withdrawals). These never throw: every outcome is classified, because a transfer
// request that may have reached Paystack but got no usable answer must be verified, never repeated.
// ---------------------------------------------------------------------------------------------
import { http } from '@/lib/purchases/http';

const authJson = () => ({ Authorization: `Bearer ${requireEnv('PAYSTACK_SECRET_KEY')}`, 'Content-Type': 'application/json' });

export type Bank = { name: string; code: string };
let bankCache: { at: number; banks: Bank[] } | null = null;

export async function listBanks(): Promise<Bank[]> {
  if (bankCache && Date.now() - bankCache.at < 6 * 3600_000) return bankCache.banks;
  const r = await http(`${BASE}/bank?country=nigeria&currency=NGN&perPage=200`, { headers: authJson() }, 15_000);
  if (r.kind !== 'response' || r.status !== 200 || !Array.isArray(r.json?.data)) {
    if (bankCache) return bankCache.banks; // a stale list beats no list
    throw new Error('Could not load the bank list');
  }
  const banks = (r.json.data as any[])
    .filter((b) => b.code && b.name && b.active !== false)
    .map((b) => ({ name: String(b.name), code: String(b.code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  bankCache = { at: Date.now(), banks };
  return banks;
}

export type ResolveResult = { ok: true; accountName: string } | { ok: false; reason: 'not_found' | 'unavailable'; message: string };

export async function resolveAccount(accountNumber: string, bankCode: string): Promise<ResolveResult> {
  const r = await http(`${BASE}/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`, { headers: authJson() }, 15_000);
  if (r.kind === 'no_response') return { ok: false, reason: 'unavailable', message: r.reason };
  if (r.status === 200 && r.json?.data?.account_name) return { ok: true, accountName: String(r.json.data.account_name) };
  if (r.status === 422 || r.status === 404) return { ok: false, reason: 'not_found', message: String(r.json?.message ?? 'Could not resolve account name') };
  return { ok: false, reason: 'unavailable', message: String(r.json?.message ?? `HTTP ${r.status}`) };
}

/** Throws if the recipient could not be created (nothing has been charged at this point). */
export async function createRecipient(i: { name: string; accountNumber: string; bankCode: string }): Promise<string> {
  const r = await http(`${BASE}/transferrecipient`, {
    method: 'POST', headers: authJson(),
    body: JSON.stringify({ type: 'nuban', name: i.name, account_number: i.accountNumber, bank_code: i.bankCode, currency: 'NGN' }),
  }, 20_000);
  const code = r.kind === 'response' ? r.json?.data?.recipient_code : null;
  if (!code) throw new Error(r.kind === 'response' ? String(r.json?.message ?? `HTTP ${r.status}`) : r.reason);
  return String(code);
}

/**
 * Paystack statuses: success, failed, reversed, abandoned, blocked and rejected are conclusive (nothing reached the
 * customer, or it came back). pending and otp are NOT conclusive: wait. Anything unrecognised is treated as waiting.
 */
const CONCLUSIVE_FAILURE = new Set(['failed', 'reversed', 'abandoned', 'blocked', 'rejected']);

export type TransferResult =
  | { state: 'success' | 'processing'; transferCode?: string; note?: string; raw?: unknown }
  | { state: 'failed'; reason: string; raw?: unknown }
  | { state: 'unknown'; reason: string }
  | { state: 'not_found' };

function classify(status: string, transferCode?: string, raw?: unknown): TransferResult {
  const s = status.toLowerCase();
  if (s === 'success') return { state: 'success', transferCode, raw };
  if (CONCLUSIVE_FAILURE.has(s)) return { state: 'failed', reason: `Paystack status: ${s}`, raw };
  return { state: 'processing', transferCode, note: s === 'otp' ? 'otp_required' : undefined, raw };
}

export async function initiateTransfer(i: { amountKobo: number; recipient: string; reference: string; reason: string }): Promise<TransferResult> {
  const r = await http(`${BASE}/transfer`, {
    method: 'POST', headers: authJson(),
    body: JSON.stringify({ source: 'balance', amount: i.amountKobo, recipient: i.recipient, reference: i.reference, reason: i.reason, currency: 'NGN' }),
  }, 25_000);
  if (r.kind === 'no_response') return { state: 'unknown', reason: `No response (${r.reason})` };
  if (r.status >= 500 || !r.json) return { state: 'unknown', reason: `Unusable response (HTTP ${r.status})` };

  const message = String(r.json.message ?? '');
  if (r.status >= 200 && r.status < 300 && r.json.status === true && r.json.data?.status) {
    return classify(String(r.json.data.status), r.json.data.transfer_code ? String(r.json.data.transfer_code) : undefined, { status: r.json.data.status, transfer_code: r.json.data.transfer_code });
  }
  // The reference was seen before: a request with it already exists. Find out what happened to it.
  if (/reference/i.test(message) && /(exist|duplicate|already|used)/i.test(message)) return { state: 'unknown', reason: 'Reference already used' };
  // Any other 4xx means Paystack rejected the request and created nothing.
  if (r.status >= 400 && r.status < 500) return { state: 'failed', reason: message || `Rejected (HTTP ${r.status})`, raw: { message } };
  return { state: 'unknown', reason: `Ambiguous response (HTTP ${r.status})` };
}

export async function verifyTransfer(reference: string): Promise<TransferResult> {
  const r = await http(`${BASE}/transfer/verify/${encodeURIComponent(reference)}`, { headers: authJson() }, 20_000);
  if (r.kind === 'no_response') return { state: 'unknown', reason: r.reason };
  if (r.status === 404) return { state: 'not_found' };
  if (r.status >= 500 || !r.json) return { state: 'unknown', reason: `HTTP ${r.status}` };
  if (r.status === 200 && r.json.data?.status) {
    return classify(String(r.json.data.status), r.json.data.transfer_code ? String(r.json.data.transfer_code) : undefined, { status: r.json.data.status, transfer_code: r.json.data.transfer_code });
  }
  return { state: 'unknown', reason: String(r.json?.message ?? `HTTP ${r.status}`) };
}

/** Paystack's available balance in naira. Withdrawals fail if this runs out. */
export async function paystackBalance(): Promise<{ amount: number; currency: string } | null> {
  const r = await http(`${BASE}/balance`, { headers: authJson() }, 10_000);
  if (r.kind !== 'response' || r.status !== 200 || !Array.isArray(r.json?.data)) return null;
  const ngn = (r.json.data as any[]).find((b) => b.currency === 'NGN');
  return ngn && Number.isFinite(Number(ngn.balance)) ? { amount: Number(ngn.balance) / 100, currency: 'NGN' } : null;
}
