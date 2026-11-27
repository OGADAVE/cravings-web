import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { reportDeposit } from '@/lib/crypto/transfers';
import { CryptoError } from '@/lib/crypto/errors';

const schema = z.object({ asset: z.string().min(2).max(10), networkId: z.string().uuid(), amount: z.number().positive(), txHash: z.string().min(10).max(200) });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  try {
    return NextResponse.json({ id: await reportDeposit(user.id, parsed.data) }, { status: 202 });
  } catch (e) {
    if (e instanceof CryptoError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('deposit report failed', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
