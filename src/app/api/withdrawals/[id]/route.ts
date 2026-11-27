import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/** Customer-facing status. Internal states and provider details are never exposed. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const { data: w } = await supabase.from('bank_withdrawals').select('id, status').eq('id', id).maybeSingle(); // RLS: own rows only
  if (!w) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const status = w.status === 'success' ? 'delivered' : w.status === 'failed' ? 'refunded' : 'processing';
  return NextResponse.json({ id: w.id, status });
}
