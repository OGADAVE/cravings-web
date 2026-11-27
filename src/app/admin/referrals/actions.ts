'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { back } from '../_lib';

const PATH = '/admin/referrals';

export async function saveReferralSettings(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const n = (k: string) => Number(formData.get(k));
  const value = {
    enabled: formData.get('enabled') === 'on', bonus_ngn: n('bonus'), referee_bonus_ngn: n('refereeBonus'), min_deposit_ngn: n('minDeposit'),
    window_days: n('windowDays'), monthly_cap_per_referrer: n('cap'), min_claim_ngn: n('minClaim'), referrer_min_kyc_tier: n('referrerTier'),
  };
  if (![value.bonus_ngn, value.referee_bonus_ngn, value.min_deposit_ngn, value.min_claim_ngn, value.monthly_cap_per_referrer].every((x) => x >= 0)) back(PATH, 'error', 'Amounts cannot be negative.');
  if (!Number.isInteger(value.window_days) || value.window_days < 1 || value.window_days > 365) back(PATH, 'error', 'The qualifying window must be 1 to 365 days.');
  if (!Number.isInteger(value.referrer_min_kyc_tier) || value.referrer_min_kyc_tier < 0 || value.referrer_min_kyc_tier > 2) back(PATH, 'error', 'Referrer tier must be 0, 1 or 2.');
  if (value.enabled && value.bonus_ngn <= 0 && value.referee_bonus_ngn <= 0) back(PATH, 'error', 'Set a bonus before switching the programme on.');

  const d = createAdminClient();
  const { data: before } = await d.from('app_settings').select('value').eq('key', 'referral').maybeSingle();
  const { error } = await d.from('app_settings').upsert({ key: 'referral', value, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'referral.settings', targetTable: 'app_settings', targetId: 'referral', before: before?.value, after: value });
  revalidatePath(PATH);
  back(PATH, 'notice', 'Referral settings saved. They apply to deposits from now on.');
}

export async function payReferral(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id')); const amount = Number(formData.get('amount')); const note = String(formData.get('note') ?? '').trim();
  if (!(amount > 0)) back(PATH, 'error', 'Enter the bonus amount.');
  if (note.length < 5) back(PATH, 'error', 'Write a short reason. It is kept in the audit log.');
  const { data, error } = await createAdminClient().rpc('admin_pay_referral', { p_referral: id, p_amount: amount, p_note: note });
  if (error) back(PATH, 'error', error.message);
  await logAdminAction({ adminId: user.id, action: 'referral.pay_manual', targetTable: 'referrals', targetId: id, after: { amount, note, result: data } });
  revalidatePath(PATH);
  back(PATH, 'notice', data === 'already_paid' ? 'That referral was already paid.' : 'Bonus paid.');
}

export async function rejectReferral(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance', 'support']);
  const id = String(formData.get('id')); const note = String(formData.get('note') ?? '').trim();
  if (note.length < 5) back(PATH, 'error', 'Write a short reason. It is kept in the audit log.');
  const { data, error } = await createAdminClient().from('referrals').update({ bonus_status: 'ineligible', note }).eq('id', id).in('bonus_status', ['pending', 'expired']).select('id');
  if (error) back(PATH, 'error', error.message);
  if (!data?.length) back(PATH, 'error', 'Only waiting referrals can be marked ineligible.');
  await logAdminAction({ adminId: user.id, action: 'referral.reject', targetTable: 'referrals', targetId: id, after: { note } });
  revalidatePath(PATH);
  back(PATH, 'notice', 'Marked as not eligible.');
}
