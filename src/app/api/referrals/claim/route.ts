import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });
  const { data, error } = await createAdminClient().rpc('claim_referral_earnings', { p_user: user.id, p_amount: null });
  if (error) {
    const m = error.message;
    const friendly = /No referral earnings|Insufficient referral/.test(m) ? 'You have no referral earnings to move yet.' : /Minimum to move/.test(m) ? m.replace(/^.*(Minimum to move is [\d.]+).*$/, '$1') + ' naira.' : 'Could not move your earnings. Please try again.';
    return NextResponse.json({ error: friendly }, { status: 400 });
  }
  return NextResponse.json({ moved: Number(data) });
}
