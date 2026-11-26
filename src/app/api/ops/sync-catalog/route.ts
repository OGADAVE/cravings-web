import { NextResponse } from 'next/server';
import { isOpsAuthorized } from '@/lib/ops-auth';
import { syncCatalog } from '@/lib/purchases/catalog';

export const maxDuration = 60;

// POST /api/ops/sync-catalog?provider=vtpass   (Authorization: Bearer $CRON_SECRET)
export async function POST(request: Request) {
  if (!isOpsAuthorized(request)) return new NextResponse('unauthorized', { status: 401 });
  const provider = new URL(request.url).searchParams.get('provider');
  if (!provider) return NextResponse.json({ error: 'provider is required' }, { status: 400 });
  try {
    return NextResponse.json(await syncCatalog(provider));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'sync failed' }, { status: 502 });
  }
}
