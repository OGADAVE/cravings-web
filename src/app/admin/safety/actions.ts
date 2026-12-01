'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendAlert } from '@/lib/alerts';
import { back } from '../_lib';

const PATH = '/admin/safety';

export async function saveSecuritySettings(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const threshold = Number(formData.get('threshold'));
  if (!(threshold >= 0)) back(PATH, 'error', 'Enter 0 or more.');
  const value = { pin_purchase_threshold_ngn: threshold, pin_for_trades: formData.get('trades') === 'on' };
  const d = createAdminClient();
  const { data: before } = await d.from('app_settings').select('value').eq('key', 'security').maybeSingle();
  const { error } = await d.from('app_settings').upsert({ key: 'security', value, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'safety.pin_settings', targetTable: 'app_settings', targetId: 'security', before: before?.value, after: value });
  revalidatePath(PATH);
  back(PATH, 'notice', 'PIN settings saved. They apply to the next action a customer takes.');
}

export async function saveAlertThresholds(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const thresholds: Record<string, number> = {};
  for (const key of formData.getAll('keys').map(String)) {
    const raw = String(formData.get(`th_${key}`) ?? '').trim();
    if (raw === '') continue;
    const n = Number(raw);
    if (!(n >= 0)) back(PATH, 'error', 'Alert levels must be 0 or more.');
    thresholds[key] = n;
  }
  const d = createAdminClient();
  const { data: before } = await d.from('app_settings').select('value').eq('key', 'alerts').maybeSingle();
  const { error } = await d.from('app_settings').upsert({ key: 'alerts', value: { thresholds }, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'safety.alert_levels', targetTable: 'app_settings', targetId: 'alerts', before: before?.value, after: { thresholds } });
  revalidatePath(PATH);
  back(PATH, 'notice', 'Alert levels saved.');
}

export async function sendTestAlert() {
  await requireAdmin(['super_admin']);
  if (!process.env.ALERT_WEBHOOK_URL) back(PATH, 'error', 'ALERT_WEBHOOK_URL is not set on the server yet.');
  await sendAlert(`test:${Date.now()}`, 'This is a test alert from the admin dashboard. If you can read it, alerts are working.');
  back(PATH, 'notice', 'Test alert sent. Check your Slack or Discord channel.');
}
