import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAdapter } from './adapters';
import { ServiceUnavailableError } from './errors';
import type { PurchaseService } from './types';

export type Candidate = { providerCode: string; productCode: string; cost: number; priority: number };

export type ServiceRow = {
  is_enabled: boolean;
  routing_strategy: 'priority' | 'cheapest';
  max_attempts: number;
  min_amount: number | null;
  max_amount: number | null;
  margin_type: 'percent' | 'flat';
  margin_value: number;
  unit_price: number | null;
};

export async function loadService(service: PurchaseService): Promise<ServiceRow> {
  const { data } = await createAdminClient().from('services')
    .select('is_enabled, routing_strategy, max_attempts, min_amount, max_amount, margin_type, margin_value, unit_price')
    .eq('code', service).maybeSingle();
  if (!data?.is_enabled) throw new ServiceUnavailableError();
  return data as ServiceRow;
}

type Args = {
  service: PurchaseService;
  /** network slug, DisCo code, betting operator code, or 'any' */
  scope: string;
  variant?: string;
  /** what the customer is charged in total */
  price: number;
  /** value delivered by the provider (airtime, electricity, betting); defaults to price */
  faceAmount?: number;
  /** SMS: segments x recipients */
  units?: number;
  dataPlanId?: string | null;
  exclude?: string[];
  /** only these providers may be used (bulk SMS: where the sender name is registered) */
  onlyProviders?: string[];
  attemptsSoFar?: number;
};

async function usableProviders(service: PurchaseService, exclude: string[] = [], only?: string[]) {
  const db = createAdminClient();
  const { data: slots } = await db.from('provider_services').select('provider_code, priority').eq('service_code', service).eq('is_active', true);
  const codes = (slots ?? []).map((s) => s.provider_code).filter((c) => !exclude.includes(c) && (!only || only.includes(c)) && getAdapter(c));
  if (codes.length === 0) return { priority: new Map<string, number>(), usable: new Set<string>() };
  const nowIso = new Date().toISOString();
  const { data: providers } = await db.from('providers').select('code, is_active, health_status, circuit_open_until').in('code', codes);
  const usable = new Set(
    (providers ?? [])
      .filter((p) => p.is_active && p.health_status !== 'down' && (!p.circuit_open_until || p.circuit_open_until <= nowIso))
      .map((p) => p.code),
  );
  return { priority: new Map((slots ?? []).map((s) => [s.provider_code, s.priority as number])), usable };
}

/**
 * Ordered list of providers that may be tried next for this purchase.
 * Filters: service on, provider active and configured, circuit closed, product available,
 * and the provider's cost must not exceed what the customer pays (we never sell at a loss).
 * `exclude` holds providers already tried for this order. `attemptsSoFar` enforces services.max_attempts.
 */
export async function selectCandidates(args: Args): Promise<Candidate[]> {
  const db = createAdminClient();
  const svc = await loadService(args.service);
  const remaining = svc.max_attempts - (args.attemptsSoFar ?? 0);
  if (remaining <= 0) return [];

  const { priority, usable } = await usableProviders(args.service, args.exclude, args.onlyProviders);
  if (usable.size === 0) return [];

  let q = db.from('provider_products').select('provider_code, product_code, cost_price, discount_percent')
    .eq('service_code', args.service).eq('network', args.scope).eq('variant', args.variant ?? '')
    .eq('is_available', true).in('provider_code', [...usable]);
  if (args.service === 'data') {
    if (!args.dataPlanId) return [];
    q = q.eq('data_plan_id', args.dataPlanId);
  }
  const { data: products } = await q;

  const face = args.faceAmount ?? args.price;
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const p of products ?? []) {
    if (seen.has(p.provider_code)) continue; // one product per provider
    let cost: number;
    if (args.service === 'data') cost = p.cost_price === null ? NaN : Number(p.cost_price);
    else if (args.service === 'bulk_sms') cost = p.cost_price === null ? NaN : Number(p.cost_price) * (args.units ?? 1);
    else cost = face * (1 - Number(p.discount_percent ?? 0) / 100);
    if (!Number.isFinite(cost) || cost > args.price + 1e-9) continue;
    seen.add(p.provider_code);
    out.push({ providerCode: p.provider_code, productCode: p.product_code, cost, priority: priority.get(p.provider_code) ?? 99 });
  }

  out.sort(svc.routing_strategy === 'cheapest'
    ? (a, b) => a.cost - b.cost || a.priority - b.priority
    : (a, b) => a.priority - b.priority);
  return out.slice(0, remaining);
}

/** Providers that can look up this meter or account, in priority order. Verification is free, so no cost filter. */
export async function selectValidators(args: { service: 'electricity' | 'betting'; scope: string; variant?: string }) {
  const db = createAdminClient();
  await loadService(args.service);
  const { priority, usable } = await usableProviders(args.service);
  if (usable.size === 0) return [] as { providerCode: string; productCode: string }[];
  const { data: products } = await db.from('provider_products').select('provider_code, product_code')
    .eq('service_code', args.service).eq('network', args.scope).eq('variant', args.variant ?? '')
    .eq('is_available', true).in('provider_code', [...usable]);
  return (products ?? [])
    .filter((p) => getAdapter(p.provider_code)?.verify)
    .sort((a, b) => (priority.get(a.provider_code) ?? 99) - (priority.get(b.provider_code) ?? 99))
    .map((p) => ({ providerCode: p.provider_code, productCode: p.product_code }));
}
