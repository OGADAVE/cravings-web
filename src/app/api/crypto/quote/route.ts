import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createQuote } from '@/lib/crypto/trade';
import { CryptoError } from '@/lib/crypto/errors';

const schema = z.object({ asset: z.string().min(2).max(10), side: z.enum(['buy', 'sell']), mode: z.enum(['ngn', 'crypto']), amount: z.number().positive() });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  try {
    return NextResponse.json(await createQuote(user.id, parsed.data));
  } catch (e) {
    if (e instanceof CryptoError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('quote failed', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
