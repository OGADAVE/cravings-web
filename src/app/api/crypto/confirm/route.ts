import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { confirmQuote } from '@/lib/crypto/trade';
import { CryptoError } from '@/lib/crypto/errors';

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const parsed = z.object({ quoteId: z.string().uuid() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  try {
    return NextResponse.json({ orderId: await confirmQuote(user.id, parsed.data.quoteId) });
  } catch (e) {
    if (e instanceof CryptoError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('confirm failed', e);
    return NextResponse.json({ error: 'Something went wrong. Check History before trying again.' }, { status: 500 });
  }
}
