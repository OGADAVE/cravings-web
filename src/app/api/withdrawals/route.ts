import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { startWithdrawal, WithdrawalError } from '@/lib/withdrawals';
import { PinError } from '@/lib/pin';
import { InsufficientBalanceError } from '@/lib/purchases/errors';

export const maxDuration = 60; // the transfer call can take up to 25s

const schema = z.object({
  bankCode: z.string().min(2).max(10), accountNumber: z.string().regex(/^\d{10}$/), amount: z.number().int().positive(),
  verification: z.string().min(10), idempotencyKey: z.string().uuid(), pin: z.string().max(8).optional(),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  try {
    return NextResponse.json(await startWithdrawal(user.id, parsed.data), { status: 202 });
  } catch (e) {
    if (e instanceof PinError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    if (e instanceof WithdrawalError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof InsufficientBalanceError) return NextResponse.json({ error: 'Your balance is too low for this amount plus the fee.' }, { status: 402 });
    console.error('withdrawal failed', e);
    return NextResponse.json({ error: 'Something went wrong. Check your transactions before trying again; the same request is never sent twice.' }, { status: 500 });
  }
}
