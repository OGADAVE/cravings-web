'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { reconcileWithdrawal, resolveHeld } from '@/lib/withdrawals';
import { back } from '../_lib';

const PATH = '/admin/withdrawals';

export async function saveWithdrawalSettings(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const n = (k: string) => Number(formData.get(k));
  const enabled = formData.get('enabled') === 'on';
  const min = n('min'); const max = n('max'); const feeValue = n('feeValue'); const minTier = n('minTier');
  const feeType = String(formData.get('feeType'));
  const l1 = n('limit1'); const l2 = n('limit2');

  if (!(min > 0) || !(max >= min)) back(PATH, 'error', 'The smallest withdrawal must be above 0 and not above the largest.');
  if (feeType !== 'flat' && feeType !== 'percent') back(PATH, 'error', 'Choose a fee type.');
  if (!(feeValue >= 0)) back(PATH, 'error', 'Enter a valid fee.');
  if (!Number.isInteger(minTier) || minTier < 0 || minTier > 2) back(PATH, 'error', 'Required verification tier must be 0, 1 or 2.');
  if (!(l1 > 0) || !(l2 >= l1)) back(PATH, 'error', 'Daily limits must be above 0, and Tier 2 must be at least Tier 1.');
  if (enabled && !process.env.PAYSTACK_SECRET_KEY) back(PATH, 'error', 'Cannot switch on: PAYSTACK_SECRET_KEY is not set on the server.');

  const [{ data: beforeSvc }, { data: beforeSet }] = await Promise.all([
    d.from('services').select('*').eq('code', 'withdrawal').maybeSingle(),
    d.from('app_settings').select('value').eq('key', 'withdrawal').maybeSingle(),
  ]);
  const settings = { require_name_match: formData.get('nameMatch') === 'on', daily_limits: { '1': l1, '2': l2 } };
  const a = await d.from('services').update({ is_enabled: enabled, min_amount: min, max_amount: max, margin_type: feeType, margin_value: feeValue, min_kyc_tier: minTier, updated_by: user.id }).eq('code', 'withdrawal');
  const b = await d.from('app_settings').upsert({ key: 'withdrawal', value: settings, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (a.error || b.error) back(PATH, 'error', `Could not save: ${(a.error ?? b.error)!.message}`);
  await logAdminAction({ adminId: user.id, action: 'withdrawal.settings', targetTable: 'services', targetId: 'withdrawal', before: { service: beforeSvc, settings: beforeSet?.value }, after: { enabled, min, max, feeType, feeValue, minTier, settings } });
  revalidatePath(PATH); revalidatePath('/admin');
  back(PATH, 'notice', 'Withdrawal settings saved.');
}

export async function recheckWithdrawal(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance', 'support']);
  const id = String(formData.get('id'));
  let result: string;
  try { result = await reconcileWithdrawal(id); } catch (e) { back(PATH, 'error', e instanceof Error ? e.message : 'Could not check.'); }
  await logAdminAction({ adminId: user.id, action: 'withdrawal.recheck', targetTable: 'bank_withdrawals', targetId: id, after: { result } });
  revalidatePath(PATH);
  back(PATH, 'notice', `Checked with Paystack: ${result}.`);
}

/** After looking at the transfer in Paystack's own dashboard. */
export async function resolveWithdrawal(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id')); const outcome = String(formData.get('outcome'));
  if (formData.get('checked') !== 'on') back(PATH, 'error', 'Tick the box to confirm you checked Paystack.');
  if (outcome !== 'paid' && outcome !== 'refund') back(PATH, 'error', 'Choose an outcome.');
  let result: string;
  try { result = await resolveHeld(id, outcome); } catch (e) { back(PATH, 'error', e instanceof Error ? e.message : 'Could not resolve.'); }
  await logAdminAction({ adminId: user.id, action: `withdrawal.resolve_${outcome}`, targetTable: 'bank_withdrawals', targetId: id, after: { result } });
  revalidatePath(PATH); revalidatePath('/admin');
  back(PATH, 'notice', outcome === 'paid' ? 'Marked as paid.' : 'Refunded to the customer.');
}
