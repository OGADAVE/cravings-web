import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { verifyAccount, WithdrawalError } from '@/lib/withdrawals';

export const maxDuration = 30;
const schema = z.object({ bankCode: z.string().min(2).max(10), accountNumber: z.string().regex(/^\d{10}$/) });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Enter the bank and the 10-digit account number.' }, { status: 400 });
  try {
    return NextResponse.json(await verifyAccount(user.id, parsed.data.bankCode, parsed.data.accountNumber));
  } catch (e) {
    if (e instanceof WithdrawalError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('verify account failed', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
