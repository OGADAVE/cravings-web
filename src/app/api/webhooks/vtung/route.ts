import { NextResponse } from 'next/server';
import { verifyVtungSignature } from '@/lib/purchases/adapters/vtung';
import { handleProviderWebhook } from '@/lib/purchases/webhooks';

export const maxDuration = 30;

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyVtungSignature(raw, request.headers.get('x-vtu-signature-256'))) return new NextResponse('invalid signature', { status: 401 });
  let body: any;
  try { body = JSON.parse(raw); } catch { return new NextResponse('bad payload', { status: 400 }); }

  // The public docs do not show the payload shape; accept the likely locations of the transaction reference.
  const reference: string | undefined = body?.data?.reference ?? body?.transaction?.reference ?? body?.data?.transaction?.reference ?? body?.reference;
  const eventId = request.headers.get('x-vtu-delivery') ?? `vtung:${reference}:${body?.event ?? ''}`;
  try {
    await handleProviderWebhook('vtung', eventId, reference, body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('vtung webhook', e);
    return new NextResponse('retry', { status: 500 });
  }
}
