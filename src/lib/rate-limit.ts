import 'server-only';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/admin';

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'unknown').trim();
}

/** Short stable fingerprint so emails and other personal data never sit in the limiter table. */
export const fingerprint = (value: string) => createHash('sha256').update(value.toLowerCase().trim()).digest('hex').slice(0, 24);

/**
 * True while within the limit. If the limiter itself is unreachable it lets the request through (and logs):
 * a database hiccup should not lock every customer out of logging in.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc('check_rate_limit', { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
  if (error) { console.error('rate limiter unavailable', error.message); return true; }
  return data === true;
}
