import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getAdapter } from '@/lib/purchases/adapters';
import { selectValidators } from '@/lib/purchases/routing';
import { signVerified } from '@/lib/purchases/validation';
import { BETTING_OPERATORS, DISCOS, METER_TYPES } from '@/lib/purchases/static-catalog';
import { ServiceUnavailableError } from '@/lib/purchases/errors';

export const maxDuration = 60;

const schema = z.discriminatedUnion('service', [
  z.object({ service: z.literal('electricity'), disco: z.string(), meterType: z.enum(METER_TYPES), meterNumber: z.string().regex(/^\d{6,20}$/) }),
  z.object({ service: z.literal('betting'), operator: z.string(), accountId: z.string().min(3).max(40).regex(/^[A-Za-z0-9_.-]+$/) }),
]);

/** Free lookup of a meter or betting account. No money moves here. Returns a signed token the purchase step requires. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the details and try again.' }, { status: 400 });
  const b = parsed.data;

  const scope = b.service === 'electricity' ? b.disco : b.operator;
  const variant = b.service === 'electricity' ? b.meterType : '';
  const account = b.service === 'electricity' ? b.meterNumber : b.accountId;
  const known = b.service === 'electricity' ? DISCOS.some((d) => d.code === scope) : BETTING_OPERATORS.some((o) => o.code === scope);
  if (!known) return NextResponse.json({ error: 'Choose a provider from the list.' }, { status: 400 });

  try {
    const validators = await selectValidators({ service: b.service, scope, variant });
    if (validators.length === 0) return NextResponse.json({ error: 'This service is unavailable right now. Please try again later.' }, { status: 503 });

    for (const v of validators) {
      const out = await getAdapter(v.providerCode)!.verify!({ service: b.service, network: scope, variant, account, productCode: v.productCode });
      if (out.state === 'valid') {
        const token = signVerified({ userId: user.id, service: b.service, scope, variant, account, customerName: out.customerName, address: out.address, minAmount: out.minAmount });
        return NextResponse.json({ customerName: out.customerName, address: out.address ?? null, minAmount: out.minAmount ?? null, token });
      }
      if (out.state === 'invalid') {
        return NextResponse.json({ error: b.service === 'electricity' ? "We couldn't find that meter. Check the number and meter type." : "We couldn't find that account. Check the ID and platform." }, { status: 422 });
      }
      // unavailable: this lookup costs nothing, so try the next provider
    }
    return NextResponse.json({ error: 'We could not check this right now. Please try again in a moment.' }, { status: 503 });
  } catch (e) {
    if (e instanceof ServiceUnavailableError) return NextResponse.json({ error: e.message }, { status: 503 });
    console.error('validate failed', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
