import type { NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Skip static files and the Paystack webhook (it has no user session).
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.png|logo.*\\.png|api/webhooks).*)'],
};
