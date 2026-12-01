import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { siteUrl } from '@/lib/env';

const TYPES = ['recovery', 'signup', 'email', 'magiclink', 'invite', 'email_change'];
const safeNext = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') ? v : '/dashboard');

/**
 * Landing point for emailed links. Handles both styles Supabase can send:
 *  - ?token_hash=...&type=...  works on any device or browser (use this in the email templates)
 *  - ?code=...                 only works in the browser that asked for the link
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const next = safeNext(sp.get('next'));
  const tokenHash = sp.get('token_hash');
  const type = sp.get('type');
  const code = sp.get('code');
  const supabase = await createClient();

  if (tokenHash && type && TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ type: type as any, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(`${siteUrl()}${next}`);
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${siteUrl()}${next}`);
  }
  return NextResponse.redirect(`${siteUrl()}/login?error=link`);
}
