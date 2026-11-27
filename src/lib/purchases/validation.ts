import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireEnv } from '@/lib/env';

/**
 * A verified meter or betting account is proven by a short-lived signed token, so a customer cannot verify one
 * account and then pay a different one. Stateless: nothing is stored.
 */
export type Verified = {
  userId: string;
  service: 'electricity' | 'betting' | 'withdrawal';
  scope: string;            // disco code, operator code or bank code
  variant: string;          // meter type or ''
  account: string;          // meter number or account id
  customerName: string;
  address?: string;
  minAmount?: number;
  exp: number;              // epoch ms
};

const secret = () => requireEnv('VALIDATION_SECRET');
const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url');

export function signVerified(v: Omit<Verified, 'exp'>, ttlMs = 15 * 60_000): string {
  const body = Buffer.from(JSON.stringify({ ...v, exp: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function readVerified(token: string): Verified | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sign(body));
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, 'base64url').toString()) as Verified;
    return v.exp > Date.now() ? v : null;
  } catch {
    return null;
  }
}
