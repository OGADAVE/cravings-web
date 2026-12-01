'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { siteUrl } from '@/lib/env';
import { normalizeNigerianPhone } from '@/lib/format';
import { clientIp, fingerprint, rateLimit } from '@/lib/rate-limit';

export type FormState = { error?: string; message?: string };

const safeNext = (v: FormDataEntryValue | null) => {
  const s = typeof v === 'string' ? v : '';
  return s.startsWith('/') && !s.startsWith('//') ? s : '/dashboard';
};

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(1) })
    .safeParse({ email: formData.get('email'), password: formData.get('password') });
  if (!parsed.success) return { error: 'Enter your email and password.' };

  // Slow down password guessing: per address and per network location.
  const ip = await clientIp();
  if (!(await rateLimit(`login:ip:${ip}`, 40, 600)) || !(await rateLimit(`login:email:${fingerprint(parsed.data.email)}`, 8, 600))) {
    return { error: 'Too many attempts. Please wait a few minutes and try again.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: 'Email or password is incorrect.' };
  redirect(safeNext(formData.get('next')));
}

export async function register(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.object({
    fullName: z.string().trim().min(2, 'Enter your full name.').max(80),
    email: z.string().trim().email('Enter a valid email address.'),
    phone: z.string(),
    password: z.string().min(8, 'Use at least 8 characters for your password.').max(72),
    referral: z.string().trim().max(32).optional(),
  }).safeParse({
    fullName: formData.get('fullName'),
    email: formData.get('email'),
    phone: formData.get('phone'),
    password: formData.get('password'),
    referral: formData.get('referral') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (formData.get('terms') !== 'on') return { error: 'Please agree to the Terms and the Privacy Policy to create an account.' };
  if (!(await rateLimit(`register:ip:${await clientIp()}`, 10, 3600))) return { error: 'Too many sign-ups from this connection. Please try again later.' };

  const phone = normalizeNigerianPhone(parsed.data.phone);
  if (!phone) return { error: 'Enter a valid Nigerian phone number, like 0803 123 4567.' };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${siteUrl()}/auth/callback`,
      // read by the handle_new_user trigger
      data: { full_name: parsed.data.fullName, phone, referral_code: parsed.data.referral ?? '', terms_accepted_at: new Date().toISOString() },
    },
  });
  if (error) {
    if (/already|registered/i.test(error.message)) return { error: 'An account with this email already exists. Log in instead.' };
    if (/database error/i.test(error.message)) return { error: 'That phone number is already linked to an account.' };
    return { error: 'We could not create your account. Try again.' };
  }
  if (!data.session) return { message: 'Check your email and tap the confirmation link to finish creating your account.' };
  redirect('/dashboard');
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/login');
}

/** Always answers the same way, so nobody can use this form to find out who has an account. */
export async function requestPasswordReset(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.object({ email: z.string().trim().email() }).safeParse({ email: formData.get('email') });
  if (!parsed.success) return { error: 'Enter a valid email address.' };
  const ip = await clientIp();
  if (!(await rateLimit(`reset:ip:${ip}`, 8, 3600)) || !(await rateLimit(`reset:email:${fingerprint(parsed.data.email)}`, 3, 3600))) {
    return { error: 'Too many requests. Please try again in a while.' };
  }
  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo: `${siteUrl()}/auth/callback?next=/reset-password` });
  return { message: 'If an account uses that email, we have sent a link to reset the password. Check your inbox and your spam folder.' };
}

export async function updatePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'This reset link has expired or was already used. Request a new one.' };

  const password = String(formData.get('password') ?? '');
  if (password.length < 8 || password.length > 72) return { error: 'Use 8 to 72 characters for your password.' };
  if (password !== String(formData.get('confirm') ?? '')) return { error: 'The two passwords do not match.' };
  if (!(await rateLimit(`pwchange:${user.id}`, 5, 3600))) return { error: 'Too many attempts. Please try again later.' };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: /same|different/i.test(error.message) ? 'Choose a password you have not used before.' : 'Could not change the password. Try again.' };
  await supabase.auth.signOut({ scope: 'others' }); // every other signed-in device must log in again
  redirect('/dashboard');
}
