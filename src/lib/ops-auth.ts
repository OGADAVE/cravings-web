import { timingSafeEqual } from 'node:crypto';

/** Bearer-secret check for cron and operations endpoints. Fails closed if CRON_SECRET is unset. */
export function isOpsAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(secret);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}
