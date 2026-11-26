'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';

export async function toggleService(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']); // re-checked on every call, never trust the page
  const code = String(formData.get('code') ?? '');
  const enable = formData.get('enable') === 'true';

  const db = createAdminClient();
  const { data: before } = await db.from('services').select('*').eq('code', code).maybeSingle();
  if (!before) return;

  const { data: after, error } = await db.from('services')
    .update({ is_enabled: enable, updated_by: user.id }).eq('code', code).select('*').single();
  if (error) throw new Error(error.message);

  await logAdminAction({
    adminId: user.id, action: enable ? 'service.enable' : 'service.disable',
    targetTable: 'services', targetId: code, before, after,
  });
  revalidatePath('/admin');
  revalidatePath('/dashboard');
}
