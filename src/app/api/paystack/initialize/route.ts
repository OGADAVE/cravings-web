import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { initializeTransaction } from '@/lib/paystack';
import { depositLimits, siteUrl } from '@/lib/env';
import { newReference } from '@/lib/format';

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  const { min, max } = depositLimits();
  const parsed = z.object({ amount: z.number().int().min(min).max(max) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: `Enter a whole amount between ₦${min.toLocaleString()} and ₦${max.toLocaleString()}.` }, { status: 400 });
  }
  const amount = parsed.data.amount;

  const db = createAdminClient();
  const { data: profile } = await db.from('profiles').select('is_suspended').eq('id', user.id).maybeSingle();
  if (!profile) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
  if (profile.is_suspended) return NextResponse.json({ error: 'This account is suspended. Contact support.' }, { status: 403 });

  const reference = newReference('CRV-DEP');

  const { data: tx, error: txErr } = await db.from('transactions').insert({
    user_id: user.id, type: 'deposit', status: 'pending', amount, currency: 'NGN',
    reference, service_category: 'wallet', provider: 'paystack', idempotency_key: reference,
  }).select('id').single();
  if (txErr || !tx) return NextResponse.json({ error: 'Could not start the payment. Try again.' }, { status: 500 });

  const { error: depErr } = await db.from('deposits').insert({
    user_id: user.id, reference, amount, currency: 'NGN', gateway: 'paystack', transaction_id: tx.id,
  });
  if (depErr) return NextResponse.json({ error: 'Could not start the payment. Try again.' }, { status: 500 });

  try {
    const init = await initializeTransaction({
      email: user.email,
      amountKobo: amount * 100,
      reference,
      callbackUrl: `${siteUrl()}/api/paystack/callback`,
      metadata: { user_id: user.id, purpose: 'wallet_funding' },
    });
    return NextResponse.json({ url: init.authorization_url, reference });
  } catch {
    await db.from('deposits').update({ status: 'failed' }).eq('reference', reference);
    await db.from('transactions').update({ status: 'failed', failure_reason: 'Could not reach Paystack' }).eq('id', tx.id);
    return NextResponse.json({ error: 'Payment service is unavailable. Try again shortly.' }, { status: 502 });
  }
}
