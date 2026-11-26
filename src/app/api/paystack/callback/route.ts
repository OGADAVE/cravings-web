import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { settleDeposit } from '@/lib/deposits';
import { siteUrl } from '@/lib/env';

export async function GET(request: NextRequest) {
  const base = siteUrl();
  const reference = request.nextUrl.searchParams.get('reference') ?? request.nextUrl.searchParams.get('trxref');
  const back = (result: string) => NextResponse.redirect(`${base}/dashboard/wallet?funding=${result}`);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${base}/login?next=/dashboard/wallet`);
  if (!reference) return back('failed');

  // RLS: only returns the deposit if it belongs to this user.
  const { data: own } = await supabase.from('deposits').select('id').eq('reference', reference).maybeSingle();
  if (!own) return back('failed');

  try {
    return back(await settleDeposit(reference));
  } catch {
    return back('pending'); // the webhook will finish it
  }
}
