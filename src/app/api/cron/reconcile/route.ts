import { NextResponse } from 'next/server';
import { isOpsAuthorized } from '@/lib/ops-auth';
import { reconcileDue } from '@/lib/purchases/reconcile';

export const maxDuration = 60;

async function run(request: Request) {
  if (!isOpsAuthorized(request)) return new NextResponse('unauthorized', { status: 401 });
  return NextResponse.json(await reconcileDue());
}
export const GET = run;
export const POST = run;
