import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter, listAdapters } from '@/lib/purchases/adapters';
import { paystackBalance } from '@/lib/paystack';
import { sendAlert } from '@/lib/alerts';

export type BalanceItem = { key: string; label: string; amount: number | null; currency: string; low: boolean; threshold: number | null };
const EVERY_MIN = 10;

/**
 * Reads the balances we can read (Paystack and providers whose API reports one), stores them for the dashboard, and
 * raises an alert when one falls below its threshold. Runs from the one-minute background job at most every 10 minutes,
 * so opening the dashboard never waits on a provider. Providers with no balance API are covered by the funds-error alert.
 */
export async function refreshBalancesIfDue(): Promise<void> {
  const d = createAdminClient();
  const { data: prev } = await d.from('app_settings').select('value').eq('key', 'balances').maybeSingle();
  const at = (prev?.value as { at?: string } | undefined)?.at;
  if (at && Date.now() - new Date(at).getTime() < EVERY_MIN * 60_000) return;

  const { data: alertSet } = await d.from('app_settings').select('value').eq('key', 'alerts').maybeSingle();
  const thresholds = ((alertSet?.value ?? {}) as { thresholds?: Record<string, number> }).thresholds ?? {};

  const readings: { key: string; label: string; read: () => Promise<{ amount: number; currency: string } | null> }[] = [];
  if (process.env.PAYSTACK_SECRET_KEY) readings.push({ key: 'paystack', label: 'Paystack (for withdrawals)', read: paystackBalance });
  for (const a of listAdapters()) {
    const ad = getAdapter(a.code);
    if (ad?.getBalance) readings.push({ key: a.code, label: a.label, read: () => ad.getBalance!() });
  }

  const items: BalanceItem[] = [];
  for (const r of readings) {
    let got: { amount: number; currency: string } | null = null;
    try { got = await r.read(); } catch { got = null; }
    const threshold = typeof thresholds[r.key] === 'number' ? thresholds[r.key] : null;
    const low = got !== null && threshold !== null && got.amount < threshold;
    items.push({ key: r.key, label: r.label, amount: got?.amount ?? null, currency: got?.currency ?? 'NGN', low, threshold });
    if (low) await sendAlert(`lowbal:${r.key}`, `${r.label} balance is low: ${got!.currency} ${got!.amount.toLocaleString()} (alert level ${threshold!.toLocaleString()}). Top it up.`);
  }
  await d.from('app_settings').upsert({ key: 'balances', value: { at: new Date().toISOString(), items }, updated_at: new Date().toISOString() }, { onConflict: 'key' });
}
