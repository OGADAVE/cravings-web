import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requestWithdrawal, withdrawalFee } from '@/lib/crypto/transfers';
import { CryptoError } from '@/lib/crypto/errors';
import { PinError } from '@/lib/pin';

const schema = z.object({ asset: z.string().min(2).max(10), networkId: z.string().uuid(), amount: z.number().positive(), address: z.string().min(10).max(200), memo: z.string().max(100).optional(), previewOnly: z.boolean().optional(), pin: z.string().max(8).optional() });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  try {
    const b = parsed.data;
    if (b.previewOnly) return NextResponse.json({ fee: await withdrawalFee(b.asset, b.networkId, b.amount) });
    return NextResponse.json({ id: await requestWithdrawal(user.id, b) }, { status: 202 });
  } catch (e) {
    if (e instanceof PinError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    if (e instanceof CryptoError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('withdraw failed', e);
    return NextResponse.json({ error: 'Something went wrong. Check History before trying again.' }, { status: 500 });
  }
}
