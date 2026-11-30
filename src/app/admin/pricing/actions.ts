'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { back } from '../_lib';

export async function saveAirtimeDiscount(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id'));
  const discount = Number(formData.get('discount'));
  const path = '/admin/pricing';
  if (!(discount >= 0 && discount < 100)) back(path, 'error', 'Discount must be between 0 and 99.9.');
  const d = createAdminClient();
  const { data: before } = await d.from('provider_products').select('provider_code, network, discount_percent').eq('id', id).maybeSingle();
  if (!before) back(path, 'error', 'Not found.');
  await d.from('provider_products').update({ discount_percent: discount }).eq('id', id);
  await logAdminAction({ adminId: user.id, action: 'pricing.airtime_discount', targetTable: 'provider_products', targetId: id, before, after: { discount_percent: discount } });
  revalidatePath(path);
  back(path, 'notice', `${before.provider_code} ${before.network} discount saved.`);
}

export async function savePlan(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const id = String(formData.get('id'));
  const intent = String(formData.get('intent'));         // save | toggle
  const price = Number(formData.get('price'));
  const keep = { network: String(formData.get('network') ?? 'mtn'), show: String(formData.get('show') ?? 'review') };
  const d = createAdminClient();
  const { data: plan } = await d.from('data_plans').select('*').eq('id', id).maybeSingle();
  if (!plan) back('/admin/pricing', 'error', 'Plan not found.', keep);
  if (!(price >= 0)) back('/admin/pricing', 'error', 'Enter a valid price.', keep);

  const activating = intent === 'toggle' && !plan.is_active;
  const next = { selling_price: price, ...(intent === 'toggle' ? { is_active: !plan.is_active } : {}) };

  // A plan may only go live if some provider can deliver it at or below the price (never sell at a loss).
  if (activating || (plan.is_active && intent === 'save')) {
    const { data: prods } = await d.from('provider_products').select('provider_code, cost_price')
      .eq('data_plan_id', id).eq('is_available', true).not('cost_price', 'is', null);
    const cheapest = Math.min(...(prods ?? []).map((p) => Number(p.cost_price)));
    if (!prods?.length) back('/admin/pricing', 'error', `${plan.name}: no provider currently offers this plan, so it cannot go live.`, keep);
    if (cheapest > price) back('/admin/pricing', 'error', `${plan.name}: the cheapest provider costs ₦${cheapest}, above your price of ₦${price}. Raise the price.`, keep);
  }

  await d.from('data_plans').update(next).eq('id', id);
  await logAdminAction({ adminId: user.id, action: intent === 'toggle' ? (activating ? 'plan.activate' : 'plan.deactivate') : 'plan.price', targetTable: 'data_plans', targetId: id, before: plan, after: next });
  revalidatePath('/admin/pricing'); revalidatePath('/dashboard/data');
  back('/admin/pricing', 'notice', `${plan.name}: ${intent === 'toggle' ? (activating ? 'switched on' : 'switched off') : 'price saved'}.`, keep);
}

/** What an SMS provider charges per SMS part. Needed before bulk SMS can use that provider. */
export async function saveSmsCost(formData: FormData) {
  const { user } = await requireAdmin(['super_admin', 'finance']);
  const provider = String(formData.get('provider'));
  const cost = Number(formData.get('cost'));
  const path = '/admin/pricing';
  if (!(cost > 0)) back(path, 'error', 'Enter what the provider charges per SMS part, above 0.');
  const d = createAdminClient();
  const { data: link } = await d.from('provider_services').select('provider_code').eq('provider_code', provider).eq('service_code', 'bulk_sms').maybeSingle();
  if (!link) back(path, 'error', 'That provider is not attached to bulk SMS. Attach it under Routing first.');
  const { data: before } = await d.from('provider_products').select('cost_price').eq('provider_code', provider).eq('service_code', 'bulk_sms').maybeSingle();
  const up = await d.from('provider_products').upsert(
    { provider_code: provider, service_code: 'bulk_sms', network: 'any', variant: '', product_code: 'sms', name: 'Bulk SMS per part', cost_price: cost, is_available: true },
    { onConflict: 'provider_code,service_code,network,variant,product_code' },
  );
  if (up.error) back(path, 'error', `Could not save: ${up.error.message}`);
  await logAdminAction({ adminId: user.id, action: 'pricing.sms_cost', targetTable: 'provider_products', targetId: `${provider}:bulk_sms`, before, after: { cost_price: cost } });
  revalidatePath(path);
  back(path, 'notice', 'SMS provider cost saved.');
}
