'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncCatalog } from '@/lib/purchases/catalog';
import { getAdapter, listAdapters } from '@/lib/purchases/adapters';
import { listTermiiSenderIds } from '@/lib/purchases/adapters/termii';
import { back } from '../_lib';

const SERVICE_CODES = ['airtime', 'data', 'electricity', 'betting', 'bulk_sms'];
const MAX_PROVIDERS_PER_SERVICE = 4; // (service, priority) is unique and priority is 1 to 9: four leaves room to reorder safely

/** Which providers are attached to a service, in priority order. Comes from the database, not from code. */
async function attached(d: ReturnType<typeof createAdminClient>, service: string): Promise<string[]> {
  const { data } = await d.from('provider_services').select('provider_code, priority').eq('service_code', service).order('priority');
  return (data ?? []).map((r) => r.provider_code as string);
}

/** Close gaps so priorities are 1..n. Parks rows out of the way first because (service, priority) is unique. */
async function renumber(d: ReturnType<typeof createAdminClient>, service: string) {
  const codes = await attached(d, service);
  for (const [i, c] of codes.entries()) await d.from('provider_services').update({ priority: 5 + i }).eq('service_code', service).eq('provider_code', c);
  for (const [i, c] of codes.entries()) await d.from('provider_services').update({ priority: i + 1 }).eq('service_code', service).eq('provider_code', c);
}
const PATH = '/admin/routing';

export async function saveServiceRouting(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const code = String(formData.get('code'));
  if (!SERVICE_CODES.includes(code)) back(PATH, 'error', 'Unknown service.');
  const providers = await attached(d, code);
  if (providers.length === 0) back(PATH, 'error', 'Attach a provider to this service first.');

  const enabled = formData.get('enabled') === 'on';
  const strategy = String(formData.get('strategy'));
  const maxAttempts = Number(formData.get('maxAttempts'));
  if (strategy !== 'priority' && strategy !== 'cheapest') back(PATH, 'error', 'Choose a routing strategy.');
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) back(PATH, 'error', 'Max providers to try must be 1 to 5.');

  const prio: Record<string, number> = {};
  const active: Record<string, boolean> = {};
  for (const p of providers) {
    prio[p] = Number(formData.get(`prio_${p}`));
    active[p] = formData.get(`active_${p}`) === 'on';
  }
  const expected = providers.map((_, i) => i + 1).join();
  if ([...Object.values(prio)].sort().join() !== expected) back(PATH, 'error', 'Give each provider a different position, starting from 1.');

  const patch: Record<string, unknown> = { is_enabled: enabled, routing_strategy: strategy, max_attempts: maxAttempts, updated_by: user.id };
  if (code !== 'data' && code !== 'bulk_sms') {
    const min = Number(formData.get('min')); const max = Number(formData.get('max'));
    if (!(min >= 0) || !(max >= min)) back(PATH, 'error', 'Minimum must be 0 or more and not above the maximum.');
    patch.min_amount = min; patch.max_amount = max;
  }
  if (code === 'data' || code === 'electricity' || code === 'betting') {
    const mt = String(formData.get('marginType')); const mv = Number(formData.get('marginValue'));
    if ((mt !== 'percent' && mt !== 'flat') || !(mv >= 0)) back(PATH, 'error', 'Enter a valid margin or fee.');
    patch.margin_type = mt; patch.margin_value = mv;
  }
  if (code === 'bulk_sms') {
    const up = Number(formData.get('unitPrice'));
    if (!(up >= 0)) back(PATH, 'error', 'Enter a valid price per SMS.');
    patch.unit_price = up;
    if (enabled && !(up > 0)) back(PATH, 'error', 'Set a price per SMS before switching bulk SMS on.');
  }

  // Never switch a service on with nothing to route to.
  if (enabled) {
    const activeCodes = providers.filter((p) => active[p] && getAdapter(p));
    let q = activeCodes.length
      ? d.from('provider_products').select('id', { count: 'exact', head: true }).eq('service_code', code).eq('is_available', true).in('provider_code', activeCodes)
      : null;
    if (q && (code === 'data' || code === 'bulk_sms')) q = q.not('cost_price', 'is', null);
    const count = q ? (await q).count : 0;
    if (!count) back(PATH, 'error', code === 'bulk_sms'
      ? 'Cannot switch on: set the SMS provider cost under Pricing, and make sure its API key is set.'
      : 'Cannot switch on: no active provider with keys set and synced products. Sync a catalogue first.');
    if (code === 'data') {
      const { count: plans } = await d.from('data_plans').select('id', { count: 'exact', head: true }).eq('is_active', true);
      if (!plans) back(PATH, 'error', 'Cannot switch data on: no data plan is active yet. Review plans under Pricing.');
    }
  }

  const [{ data: beforeSvc }, { data: beforeSlots }] = await Promise.all([
    d.from('services').select('*').eq('code', code).single(),
    d.from('provider_services').select('provider_code, priority, is_active').eq('service_code', code),
  ]);

  const upd = await d.from('services').update(patch).eq('code', code);
  if (upd.error) back(PATH, 'error', `Could not save: ${upd.error.message}`);

  // (service, priority) is unique: park rows on 5.. first, then set the final positions.
  for (const [i, p] of providers.entries()) {
    const r = await d.from('provider_services').update({ priority: 5 + i }).eq('service_code', code).eq('provider_code', p);
    if (r.error) back(PATH, 'error', `Could not reorder: ${r.error.message}`);
  }
  for (const p of providers) {
    const r = await d.from('provider_services').update({ priority: prio[p], is_active: active[p] }).eq('service_code', code).eq('provider_code', p);
    if (r.error) back(PATH, 'error', `Could not reorder: ${r.error.message}`);
  }

  await logAdminAction({
    adminId: user.id, action: 'routing.update', targetTable: 'services', targetId: code,
    before: { service: beforeSvc, slots: beforeSlots }, after: { patch, priorities: prio, active },
  });
  revalidatePath(PATH); revalidatePath('/admin'); revalidatePath('/dashboard');
  back(PATH, 'notice', `${code.replace('_', ' ')} settings saved.`);
}

export async function syncProvider(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const provider = String(formData.get('provider'));
  let msg: string;
  try {
    const r = await syncCatalog(provider);
    msg = `${provider}: ${r.products} products synced, ${r.plansCreated} new data plans (inactive, awaiting your review).`;
    await logAdminAction({ adminId: user.id, action: 'catalog.sync', targetTable: 'providers', targetId: provider, after: r });
  } catch (e) {
    back(PATH, 'error', e instanceof Error ? e.message : 'Sync failed');
  }
  revalidatePath(PATH); revalidatePath('/admin/pricing');
  back(PATH, 'notice', msg);
}

export async function toggleProvider(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const code = String(formData.get('provider'));
  const enable = formData.get('enable') === 'true';
  const adapter = listAdapters().find((a) => a.code === code);
  if (!adapter) back(PATH, 'error', 'Unknown provider.');
  const d = createAdminClient();
  const { data: before } = await d.from('providers').select('*').eq('code', code).maybeSingle();
  // upsert: a provider that was just added in code has no row yet
  const { error } = await d.from('providers').upsert({ code, name: adapter.label, is_active: enable }, { onConflict: 'code' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: enable ? 'provider.enable' : 'provider.disable', targetTable: 'providers', targetId: code, before, after: { is_active: enable } });
  revalidatePath(PATH);
  back(PATH, 'notice', `${adapter.label} ${enable ? 'enabled' : 'disabled'}. ${enable ? '' : 'New orders will skip it; attempts already in flight are still tracked.'}`);
}

/** Attach an integrated provider to a service. No SQL needed. */
export async function linkProvider(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const service = String(formData.get('service')); const code = String(formData.get('provider'));
  const adapter = listAdapters().find((a) => a.code === code);
  if (!SERVICE_CODES.includes(service) || !adapter) back(PATH, 'error', 'Choose a provider.');
  if (!adapter.supports.includes(service as any)) back(PATH, 'error', `${adapter.label} cannot provide ${service.replace('_', ' ')}.`);
  const d = createAdminClient();
  const current = await attached(d, service);
  if (current.includes(code)) back(PATH, 'error', 'It is already attached.');
  if (current.length >= MAX_PROVIDERS_PER_SERVICE) back(PATH, 'error', `A service can have at most ${MAX_PROVIDERS_PER_SERVICE} providers.`);
  await d.from('providers').upsert({ code, name: adapter.label }, { onConflict: 'code', ignoreDuplicates: true });
  const { error } = await d.from('provider_services').insert({ provider_code: code, service_code: service, priority: current.length + 1, is_active: true });
  if (error) back(PATH, 'error', `Could not attach: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'routing.provider_attach', targetTable: 'provider_services', targetId: `${service}:${code}`, after: { priority: current.length + 1 } });
  revalidatePath(PATH);
  back(PATH, 'notice', `${adapter.label} attached to ${service.replace('_', ' ')} as position ${current.length + 1}. Sync its catalogue so it has products to offer.`);
}

export async function unlinkProvider(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const service = String(formData.get('service')); const code = String(formData.get('provider'));
  const d = createAdminClient();
  const current = await attached(d, service);
  const { data: svc } = await d.from('services').select('is_enabled').eq('code', service).maybeSingle();
  if (svc?.is_enabled && current.length <= 1) back(PATH, 'error', 'This is the only provider and the service is open. Switch the service off first, or attach another provider.');
  await d.from('provider_services').delete().eq('service_code', service).eq('provider_code', code);
  await renumber(d, service);
  await logAdminAction({ adminId: user.id, action: 'routing.provider_detach', targetTable: 'provider_services', targetId: `${service}:${code}` });
  revalidatePath(PATH);
  back(PATH, 'notice', 'Provider removed from this service. Orders already in flight are still tracked.');
}

export async function resetProviderHealth(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const code = String(formData.get('provider'));
  await createAdminClient().from('providers').update({ consecutive_failures: 0, circuit_open_until: null, health_status: 'unknown' }).eq('code', code);
  await logAdminAction({ adminId: user.id, action: 'provider.reset_health', targetTable: 'providers', targetId: code });
  revalidatePath(PATH);
  back(PATH, 'notice', `${code} health reset.`);
}

/** Pull approval states from Termii and apply them to customers' sender name requests (Termii only). */
export async function syncSenderIds() {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  let updated = 0;
  try {
    for (const t of await listTermiiSenderIds()) {
      const { data: rows } = await d.from('sms_sender_ids').select('id, status, approved_providers').ilike('sender_id', t.senderId);
      for (const r of rows ?? []) {
        const has = (r.approved_providers as string[]).includes('termii');
        let list = r.approved_providers as string[];
        if (t.status === 'approved' && !has) list = [...list, 'termii'];
        if (t.status !== 'approved' && has) list = list.filter((p) => p !== 'termii');
        const status = list.length ? 'approved' : t.status === 'rejected' ? 'rejected' : 'pending';
        if (status !== r.status || list.length !== (r.approved_providers as string[]).length) {
          await d.from('sms_sender_ids').update({ status, approved_providers: list }).eq('id', r.id);
          updated += 1;
        }
      }
    }
  } catch (e) {
    back(PATH, 'error', e instanceof Error ? e.message : 'Sync failed');
  }
  await logAdminAction({ adminId: user.id, action: 'sms.sync_sender_ids', targetTable: 'sms_sender_ids', targetId: 'all', after: { updated } });
  revalidatePath(PATH);
  back(PATH, 'notice', `Termii sender names synced: ${updated} updated.`);
}

/** Approve a sender name on the providers where YOU have registered it, or reject it. */
export async function setSenderStatus(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const id = String(formData.get('id'));
  const status = String(formData.get('status'));
  if (status !== 'approved' && status !== 'rejected') back(PATH, 'error', 'Invalid status.');
  const d = createAdminClient();
  const smsProviders = await attached(d, 'bulk_sms');
  const chosen = formData.getAll('providers').map(String).filter((p) => smsProviders.includes(p));
  if (status === 'approved' && chosen.length === 0) back(PATH, 'error', 'Tick the provider(s) where this sender name is registered.');
  const { data: before } = await d.from('sms_sender_ids').select('sender_id, status, approved_providers').eq('id', id).maybeSingle();
  if (!before) back(PATH, 'error', 'Not found.');
  await d.from('sms_sender_ids').update({ status, approved_providers: status === 'approved' ? chosen : [] }).eq('id', id);
  await logAdminAction({ adminId: user.id, action: `sms.sender_${status}`, targetTable: 'sms_sender_ids', targetId: id, before, after: { status, providers: chosen } });
  revalidatePath(PATH);
  back(PATH, 'notice', `${before.sender_id} ${status}${status === 'approved' ? ` on ${chosen.join(', ')}` : ''}.`);
}

/** The sender name every customer may use, and the providers it is registered with. */
export async function saveSmsDefaults(formData: FormData) {
  const { user } = await requireAdmin(['super_admin']);
  const d = createAdminClient();
  const sender = String(formData.get('sender') ?? '').trim();
  const smsProviders = await attached(d, 'bulk_sms');
  const chosen = formData.getAll('providers').map(String).filter((p) => smsProviders.includes(p));
  if (sender && !/^[A-Za-z0-9]{3,11}$/.test(sender)) back(PATH, 'error', 'A sender name is 3 to 11 letters or numbers, no spaces.');
  if (sender && chosen.length === 0) back(PATH, 'error', 'Tick the provider(s) where this sender name is registered.');
  const { data: before } = await d.from('app_settings').select('value').eq('key', 'sms').maybeSingle();
  const value = { default_sender: sender, default_providers: sender ? chosen : [] };
  const { error } = await d.from('app_settings').upsert({ key: 'sms', value, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) back(PATH, 'error', `Could not save: ${error.message}`);
  await logAdminAction({ adminId: user.id, action: 'sms.defaults', targetTable: 'app_settings', targetId: 'sms', before: before?.value, after: value });
  revalidatePath(PATH);
  back(PATH, 'notice', sender ? `Default sender name "${sender}" saved.` : 'No default sender name: customers need an approved sender name of their own.');
}
