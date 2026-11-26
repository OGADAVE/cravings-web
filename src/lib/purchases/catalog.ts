import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter } from './adapters';
import { sizeLabel } from './plan-parse';
import type { CatalogItem } from './types';

/**
 * Pull a provider's catalogue into provider_products, then group data plans into canonical plans.
 * Canonical plans are created INACTIVE with a starting price (provider cost + the data margin set on the
 * service), so nothing reaches customers until an admin reviews it and switches it on. Admin-edited
 * prices and airtime discounts are never overwritten by a later sync.
 */
export async function syncCatalog(providerCode: string) {
  const adapter = getAdapter(providerCode);
  if (!adapter) throw new Error(`${providerCode} is not configured (missing credentials)`);
  const d = createAdminClient();
  const startedAt = new Date().toISOString();
  const items = await adapter.fetchCatalog();
  if (items.length === 0) throw new Error('Provider returned an empty catalogue; nothing changed');

  const base = (i: CatalogItem) => ({
    provider_code: providerCode, service_code: i.service, network: i.network, variant: i.variant ?? '', product_code: i.productCode,
    name: i.name, is_available: true, last_synced_at: startedAt, raw: (i.raw ?? null) as any,
  });
  const airtimeWithDiscount = items.filter((i) => ['airtime', 'electricity', 'betting'].includes(i.service) && i.discountPercent !== undefined)
    .map((i) => ({ ...base(i), discount_percent: i.discountPercent! }));
  const airtimePlain = items.filter((i) => ['airtime', 'electricity', 'betting'].includes(i.service) && i.discountPercent === undefined).map(base);
  const dataRows = items.filter((i) => i.service === 'data' && i.costPrice !== undefined)
    .map((i) => ({ ...base(i), cost_price: i.costPrice! }));

  const onConflict = 'provider_code,service_code,network,variant,product_code';
  for (const batch of [airtimeWithDiscount, airtimePlain, dataRows]) {
    for (let i = 0; i < batch.length; i += 200) {
      const { error } = await d.from('provider_products').upsert(batch.slice(i, i + 200), { onConflict });
      if (error) throw new Error(`Catalogue upsert failed: ${error.message}`);
    }
  }

  // Products the provider no longer lists become unavailable (they are never deleted).
  for (const service of ['airtime', 'data', 'electricity', 'betting']) {
    await d.from('provider_products').update({ is_available: false })
      .eq('provider_code', providerCode).eq('service_code', service)
      .or(`last_synced_at.is.null,last_synced_at.lt.${startedAt}`);
  }

  // Group data plans.
  const { data: svc } = await d.from('services').select('margin_type, margin_value').eq('code', 'data').maybeSingle();
  const withPrice = (cost: number) => {
    const v = svc?.margin_type === 'flat' ? cost + Number(svc.margin_value ?? 0) : cost * (1 + Number(svc?.margin_value ?? 0) / 100);
    return Math.ceil(v);
  };
  const groups = new Map<string, { item: CatalogItem & { network: any }; codes: string[] }>();
  for (const i of items) {
    if (i.service !== 'data' || !i.sizeMb || !i.validityDays || i.costPrice === undefined) continue;
    const key = [i.network, i.planType ?? 'standard', i.sizeMb, i.validityDays].join('|');
    const g = groups.get(key);
    if (g) { g.codes.push(i.productCode); if (i.costPrice < (g.item.costPrice ?? Infinity)) g.item = i; }
    else groups.set(key, { item: i, codes: [i.productCode] });
  }

  let plansCreated = 0;
  let linked = 0;
  for (const { item, codes } of groups.values()) {
    const planType = item.planType ?? 'standard';
    const name = `${item.network.toUpperCase()} ${sizeLabel(item.sizeMb!)} ${item.validityDays} day${item.validityDays === 1 ? '' : 's'}${planType === 'standard' ? '' : ` ${planType.toUpperCase()}`}`;
    const ins = await d.from('data_plans').upsert(
      { network: item.network, plan_type: planType, size_mb: item.sizeMb!, validity_days: item.validityDays!, name, selling_price: withPrice(item.costPrice!), is_active: false },
      { onConflict: 'network,plan_type,size_mb,validity_days', ignoreDuplicates: true },
    ).select('id');
    if (ins.data?.length) plansCreated += 1;

    const { data: plan } = await d.from('data_plans').select('id').eq('network', item.network).eq('plan_type', planType)
      .eq('size_mb', item.sizeMb!).eq('validity_days', item.validityDays!).single();
    if (!plan) continue;
    const { data: upd } = await d.from('provider_products').update({ data_plan_id: plan.id })
      .eq('provider_code', providerCode).eq('service_code', 'data').eq('network', item.network).in('product_code', codes).select('id');
    linked += upd?.length ?? 0;
  }

  return { provider: providerCode, products: items.length, plansCreated, productsLinked: linked };
}
