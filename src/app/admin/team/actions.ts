'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { back } from '../_lib';

const PATH = '/admin/team';
const ROLES = ['super_admin', 'finance', 'support', 'viewer'];

async function superAdminCount() {
  const { count } = await createAdminClient().from('admin_roles').select('user_id', { count: 'exact', head: true }).eq('role', 'super_admin');
  return count ?? 0;
}

/** Admins are never created by sign-up: a super admin grants a role to an existing customer account. */
export async function grantRole(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const email = String(formData.get('email') ?? '').trim();
  const role = String(formData.get('role'));
  if (!email.includes('@') || !ROLES.includes(role)) back(PATH, 'error', 'Enter their email and choose a role.');
  const d = createAdminClient();
  const { data: id } = await d.rpc('admin_find_user_by_email', { p_email: email });
  if (!id) back(PATH, 'error', 'No account uses that email. They need to register as a customer first.');
  const { data: before } = await d.from('admin_roles').select('role').eq('user_id', id as string).maybeSingle();
  if (before?.role === 'super_admin' && role !== 'super_admin' && (await superAdminCount()) <= 1) back(PATH, 'error', 'There must always be at least one super admin.');
  await d.from('admin_roles').upsert({ user_id: id as string, role, created_by: user.id }, { onConflict: 'user_id' });
  await d.from('profiles').update({ is_admin: true }).eq('id', id as string);
  await logAdminAction({ adminId: user.id, action: before ? 'team.role_change' : 'team.grant', targetTable: 'admin_roles', targetId: id as string, before, after: { role } });
  revalidatePath(PATH);
  back(PATH, 'notice', `${email} is now ${role.replace('_', ' ')}.`);
}

export async function revokeRole(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const id = String(formData.get('id'));
  if (id === user.id) back(PATH, 'error', 'You cannot remove your own access.');
  const d = createAdminClient();
  const { data: before } = await d.from('admin_roles').select('role').eq('user_id', id).maybeSingle();
  if (!before) back(PATH, 'error', 'Not an admin.');
  if (before.role === 'super_admin' && (await superAdminCount()) <= 1) back(PATH, 'error', 'There must always be at least one super admin.');
  await d.from('admin_roles').delete().eq('user_id', id);
  await d.from('profiles').update({ is_admin: false }).eq('id', id);
  await logAdminAction({ adminId: user.id, action: 'team.revoke', targetTable: 'admin_roles', targetId: id, before });
  revalidatePath(PATH);
  back(PATH, 'notice', 'Admin access removed.');
}
