import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { listBanks } from '@/lib/paystack';

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  try {
    return NextResponse.json(await listBanks());
  } catch {
    return NextResponse.json({ error: 'Could not load banks right now.' }, { status: 503 });
  }
}
