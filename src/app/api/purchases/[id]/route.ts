import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/** Customer-facing status. Internal states and provider details are never exposed. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  // RLS: returns the row only if it belongs to this user.
  const { data: order } = await supabase.from('vtu_orders').select('id, status, service_type, details').eq('id', id).maybeSingle();
  if (!order) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const status = order.status === 'success' ? 'delivered' : order.status === 'failed' ? 'refunded' : 'processing';
  const det = (order.details ?? {}) as Record<string, unknown>;
  return NextResponse.json({
    id: order.id, status,
    ...(status === 'delivered' && order.service_type === 'electricity' ? { token: det.token ?? null, units: det.units ?? null } : {}),
  });
}
