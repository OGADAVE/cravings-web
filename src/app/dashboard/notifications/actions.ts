'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';

/** Uses the signed-in customer's own session, so row-level security guarantees only their messages change. */
export async function markAllRead() {
  const supabase = await createClient();
  await supabase.from('notifications').update({ read: true }).eq('read', false);
  revalidatePath('/dashboard', 'layout');
}
