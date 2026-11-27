import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isValidWebhookSignature } from '@/lib/paystack';
import { settleDeposit } from '@/lib/deposits';
import { handleTransferEvent } from '@/lib/withdrawals';

export async function POST(request: Request) {
  const raw = await request.text(); // signature is computed over the exact raw body
  if (!isValidWebhookSignature(raw, request.headers.get('x-paystack-signature'))) {
    return new NextResponse('invalid signature', { status: 401 });
  }

  let event: { event?: string; data?: { id?: number; reference?: string; transfer_code?: string } };
  try {
    event = JSON.parse(raw);
  } catch {
    return new NextResponse('bad payload', { status: 400 });
  }

  const db = createAdminClient();
  const eventId = `${event.event}:${event.data?.reference ?? event.data?.id ?? 'unknown'}`;

  const { error: insertErr } = await db.from('webhook_events').insert({
    provider: 'paystack', event_id: eventId, event_type: event.event, signature_valid: true, payload: event,
  });
  if (insertErr) {
    if (insertErr.code !== '23505') return new NextResponse('error', { status: 500 });
    const { data: existing } = await db.from('webhook_events').select('processed_at')
      .eq('provider', 'paystack').eq('event_id', eventId).maybeSingle();
    if (existing?.processed_at) return NextResponse.json({ ok: true, duplicate: true });
  }

  let error: string | null = null;
  try {
    if (event.event === 'charge.success' && event.data?.reference) {
      await settleDeposit(event.data.reference);
    } else if (event.event?.startsWith('transfer.') && event.data?.reference) {
      // success / failed / reversed: re-verify with Paystack, never act on the payload's own status
      await handleTransferEvent(event.event, event.data.reference);
    }
  } catch (e) {
    error = e instanceof Error ? e.message : 'unknown error';
  }

  await db.from('webhook_events').update({ processed_at: error ? null : new Date().toISOString(), error })
    .eq('provider', 'paystack').eq('event_id', eventId);

  // 200 once we've recorded the event. If processing failed, processed_at stays null so Paystack's
  // retry (or the user's return to the callback page) will settle it.
  return error ? new NextResponse('retry', { status: 500 }) : NextResponse.json({ ok: true });
}
