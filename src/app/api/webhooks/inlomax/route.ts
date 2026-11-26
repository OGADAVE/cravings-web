import { NextResponse } from 'next/server';
import { verifyInlomaxSignature } from '@/lib/purchases/adapters/inlomax';
import { handleProviderWebhook } from '@/lib/purchases/webhooks';

export const maxDuration = 30;

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyInlomaxSignature(raw, request.headers.get('x-inlomax-signature'))) return new NextResponse('invalid signature', { status: 401 });
  let body: any;
  try { body = JSON.parse(raw); } catch { return new NextResponse('bad payload', { status: 400 }); }

  const reference: string | undefined = body?.reference;
  try {
    await handleProviderWebhook('inlomax', `inlomax:${reference}:${body?.status}`, reference, body);
    return NextResponse.json({ status: 'success' });
  } catch (e) {
    console.error('inlomax webhook', e);
    return new NextResponse('retry', { status: 500 });
  }
}
