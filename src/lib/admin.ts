import 'server-only';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export type AdminRole = 'super_admin' | 'finance' | 'support' | 'viewer';

/** Server-side RBAC gate. Non-admins are sent back to the dashboard. */
export async function requireAdmin(allowed?: AdminRole[]) {
  const user = await requireUser();
  const db = createAdminClient();
  const [{ data: profile }, { data: roleRow }] = await Promise.all([
    db.from('profiles').select('is_admin, is_suspended').eq('id', user.id).maybeSingle(),
    db.from('admin_roles').select('role').eq('user_id', user.id).maybeSingle(),
  ]);
  const role = roleRow?.role as AdminRole | undefined;
  if (!profile?.is_admin || profile.is_suspended || !role) redirect('/dashboard');
  if (allowed && !allowed.includes(role)) redirect('/admin');
  return { user, role };
}

export async function logAdminAction(args: {
  adminId: string;
  action: string;
  targetTable: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
}) {
  const { error } = await createAdminClient().from('admin_logs').insert({
    admin_id: args.adminId,
    action: args.action,
    target_table: args.targetTable,
    target_id: args.targetId,
    before: args.before ?? null,
    after: args.after ?? null,
  });
  if (error) throw new Error(`Audit log failed: ${error.message}`);
}
