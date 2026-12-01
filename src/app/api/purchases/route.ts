import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { normalizeNigerianPhone } from '@/lib/format';
import { startPurchase } from '@/lib/purchases/orchestrator';
import type { PurchaseInput } from '@/lib/purchases/quote';
import { PinError } from '@/lib/pin';
import { InsufficientBalanceError, PurchaseValidationError, ServiceUnavailableError } from '@/lib/purchases/errors';

export const maxDuration = 60; // a provider call can take up to 25s

const common = { idempotencyKey: z.string().uuid(), pin: z.string().max(8).optional() }; // key is generated once per screen load; resubmitting reuses it
const network = z.enum(['mtn', 'glo', 'airtel', '9mobile']);
const schema = z.discriminatedUnion('service', [
  z.object({ ...common, service: z.literal('airtime'), network, phone: z.string(), amount: z.number().int().positive() }),
  z.object({ ...common, service: z.literal('data'), network, phone: z.string(), planId: z.string().uuid() }),
  z.object({ ...common, service: z.literal('electricity'), disco: z.string(), meterType: z.string(), meterNumber: z.string(), amount: z.number().int().positive(), phone: z.string(), verification: z.string() }),
  z.object({ ...common, service: z.literal('betting'), operator: z.string(), accountId: z.string(), amount: z.number().int().positive(), verification: z.string(), ageConfirmed: z.boolean() }),
  z.object({ ...common, service: z.literal('bulk_sms'), senderId: z.string().min(3).max(11), message: z.string().min(1).max(1000), recipients: z.array(z.string()).min(1).max(500) }),
]);

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  const { idempotencyKey, pin, ...body } = parsed.data;

  let input: PurchaseInput;
  if (body.service === 'airtime' || body.service === 'data' || body.service === 'electricity') {
    const phone = normalizeNigerianPhone(body.phone);
    if (!phone) return NextResponse.json({ error: 'Enter a valid Nigerian phone number.' }, { status: 400 });
    input = { ...body, phone } as PurchaseInput;
  } else {
    input = body as PurchaseInput;
  }

  try {
    const res = await startPurchase(user.id, input, idempotencyKey, pin);
    return NextResponse.json(res, { status: 202 });
  } catch (e) {
    if (e instanceof PinError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    if (e instanceof PurchaseValidationError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof InsufficientBalanceError) return NextResponse.json({ error: e.message }, { status: 402 });
    if (e instanceof ServiceUnavailableError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error('purchase failed', e);
    return NextResponse.json({ error: 'Something went wrong. Check your transactions before trying again; you will not be charged twice for the same order.' }, { status: 500 });
  }
}
