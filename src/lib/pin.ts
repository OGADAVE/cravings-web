import 'server-only';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';

export type PinCode = 'pin_required' | 'pin_not_set' | 'pin_invalid' | 'pin_locked';
export class PinError extends Error {
  constructor(message: string, public status: number, public code: PinCode) { super(message); this.name = 'PinError'; }
}

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 30;
export const isPinFormat = (p: unknown): p is string => typeof p === 'string' && /^\d{4}$/.test(p);

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(pin, salt, 32).toString('hex')}`;
}

function matches(pin: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(pin, Buffer.from(saltHex, 'hex'), 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function hasPin(userId: string): Promise<boolean> {
  const { data } = await createAdminClient().from('user_pins').select('user_id').eq('user_id', userId).maybeSingle();
  return Boolean(data);
}

export async function setPin(userId: string, pin: string) {
  const { error } = await createAdminClient().from('user_pins').upsert(
    { user_id: userId, pin_hash: hashPin(pin), failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
}

export async function securitySettings(): Promise<{ purchaseThreshold: number; tradesNeedPin: boolean }> {
  const { data } = await createAdminClient().from('app_settings').select('value').eq('key', 'security').maybeSingle();
  const v = (data?.value ?? {}) as { pin_purchase_threshold_ngn?: number; pin_for_trades?: boolean };
  return { purchaseThreshold: Number.isFinite(Number(v.pin_purchase_threshold_ngn)) ? Number(v.pin_purchase_threshold_ngn) : 20000, tradesNeedPin: v.pin_for_trades !== false };
}

/** Throws unless the customer supplied their correct PIN. Wrong guesses are counted and lock the PIN. */
export async function requirePin(userId: string, pin?: string | null): Promise<void> {
  const d = createAdminClient();
  if (!pin) {
    throw (await hasPin(userId))
      ? new PinError('Enter your transaction PIN to continue.', 428, 'pin_required')
      : new PinError('Create a transaction PIN first under Profile → Security.', 409, 'pin_not_set');
  }
  if (!isPinFormat(pin)) throw new PinError('Your PIN is 4 digits.', 401, 'pin_invalid');

  const { data: begin } = await d.rpc('pin_begin_attempt', { p_user: userId });
  if (begin?.state === 'not_set') throw new PinError('Create a transaction PIN first under Profile → Security.', 409, 'pin_not_set');
  if (begin?.state === 'locked') {
    const mins = Math.max(1, Math.ceil((new Date(begin.until).getTime() - Date.now()) / 60000));
    throw new PinError(`Too many wrong PINs. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.`, 423, 'pin_locked');
  }
  if (begin?.state !== 'ok') throw new Error('PIN check unavailable');

  const { data: row } = await d.from('user_pins').select('pin_hash').eq('user_id', userId).maybeSingle();
  if (row && matches(pin, row.pin_hash)) {
    await d.rpc('pin_clear_attempts', { p_user: userId });
    return;
  }
  const { data: fail } = await d.rpc('pin_record_failure', { p_user: userId, p_max: MAX_ATTEMPTS, p_lock_minutes: LOCK_MINUTES });
  if (fail?.locked) throw new PinError(`Too many wrong PINs. Your PIN is locked for ${LOCK_MINUTES} minutes.`, 423, 'pin_locked');
  const left = Number(fail?.attempts_left ?? 0);
  throw new PinError(`Wrong PIN. ${left} attempt${left === 1 ? '' : 's'} left.`, 401, 'pin_invalid');
}
