'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { siteUrl } from '@/lib/env';
import { normalizeNigerianPhone } from '@/lib/format';

export type FormState = { error?: string; message?: string };

const safeNext = (v: FormDataEntryValue | null) => {
  const s = typeof v === 'string' ? v : '';
  return s.startsWith('/') && !s.startsWith('//') ? s : '/dashboard';
};

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(1) })
    .safeParse({ email: formData.get('email'), password: formData.get('password') });
  if (!parsed.success) return { error: 'Enter your email and password.' };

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

  const phone = normalizeNigerianPhone(parsed.data.phone);
  if (!phone) return { error: 'Enter a valid Nigerian phone number, like 0803 123 4567.' };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${siteUrl()}/auth/callback`,
      // read by the handle_new_user trigger
      data: { full_name: parsed.data.fullName, phone, referral_code: parsed.data.referral ?? '' },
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
