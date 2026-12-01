'use server';

import { revalidatePath } from 'next/cache';
import { createClient as createPlainClient } from '@supabase/supabase-js';
import { requireUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { isPinFormat, setPin } from '@/lib/pin';
import { rateLimit } from '@/lib/rate-limit';

export type PinFormState = { error?: string; message?: string };

const WEAK = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '3210', '1212', '2580', '0852']);

/** Set or change the PIN. Always asks for the account password, which also covers "I forgot my PIN". */
export async function setTransactionPin(_prev: PinFormState, formData: FormData): Promise<PinFormState> {
  const user = await requireUser();
  const password = String(formData.get('password') ?? '');
  const pin = String(formData.get('pin') ?? '');
  if (!isPinFormat(pin)) return { error: 'Your PIN must be exactly 4 digits.' };
  if (pin !== String(formData.get('confirm') ?? '')) return { error: 'The two PINs do not match.' };
  if (WEAK.has(pin)) return { error: 'That PIN is too easy to guess. Avoid repeats and simple sequences.' };
  if (!password || !user.email) return { error: 'Enter your account password.' };
  if (!(await rateLimit(`pinset:${user.id}`, 5, 900))) return { error: 'Too many attempts. Please try again in a few minutes.' };

  // Check the password with a separate client so this browser's session is left untouched.
  const verifier = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await verifier.auth.signInWithPassword({ email: user.email, password });
  if (error) return { error: 'That password is not correct.' };

  await setPin(user.id, pin);
  await createAdminClient().from('notifications').insert({ user_id: user.id, type: 'security', title: 'Transaction PIN changed', body: 'Your transaction PIN was set or changed. If this was not you, change your password and contact support now.' });
  revalidatePath('/dashboard/security');
  return { message: 'Your transaction PIN is saved.' };
}
