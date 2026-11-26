import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter } from '@/lib/purchases/adapters';
import { requestTermiiSenderId } from '@/lib/purchases/adapters/termii';

const schema = z.object({
  senderId: z.string().regex(/^[A-Za-z0-9]{3,11}$/, 'Use 3 to 11 letters or numbers, no spaces.'),
  company: z.string().trim().min(2).max(80),
  useCase: z.string().trim().min(10, 'Tell us briefly what you will send.').max(300),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { senderId, company, useCase } = parsed.data;

  const d = createAdminClient();
  const { count } = await d.from('sms_sender_ids').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'pending');
  if ((count ?? 0) >= 3) return NextResponse.json({ error: 'You already have 3 requests waiting for approval.' }, { status: 429 });

  const ins = await d.from('sms_sender_ids').insert({ user_id: user.id, sender_id: senderId, company, use_case: useCase, status: 'pending' });
  if (ins.error) {
    if (ins.error.code === '23505') return NextResponse.json({ error: 'You have already requested that sender name.' }, { status: 409 });
    return NextResponse.json({ error: 'Could not save your request.' }, { status: 500 });
  }

  // Best effort. If the provider is unreachable the request stays pending and an admin can resend it.
  if (getAdapter('termii')) await requestTermiiSenderId(senderId, useCase, company).catch(() => null);
  return NextResponse.json({ ok: true }, { status: 201 });
}
