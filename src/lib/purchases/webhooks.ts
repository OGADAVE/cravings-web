import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { reconcileAttempt } from './reconcile';

/**
 * Provider webhooks only tell us "something changed". We never act on the payload's status: we find the
 * attempt by the provider's reference and re-query the provider, then act on that answer.
 */
export async function handleProviderWebhook(provider: 'vtung' | 'inlomax', eventId: string, reference: string | undefined, payload: unknown) {
  const d = createAdminClient();
  const ins = await d.from('webhook_events').insert({
    provider, event_id: eventId, event_type: 'status_update', signature_valid: true, payload: payload as any,
  });
  if (ins.error) {
    if (ins.error.code !== '23505') throw new Error(ins.error.message);
    const { data: prev } = await d.from('webhook_events').select('processed_at').eq('provider', provider).eq('event_id', eventId).maybeSingle();
    if (prev?.processed_at) return 'duplicate';
  }

  let error: string | null = null;
  let result = 'unmatched';
  if (reference) {
    const { data: att } = await d.from('purchase_attempts').select('id').eq('provider_code', provider).eq('provider_reference', reference).maybeSingle();
    if (att) {
      try { result = await reconcileAttempt(att.id); } catch (e) { error = e instanceof Error ? e.message : 'error'; }
    } else {
      error = 'unmatched reference'; // the reconciler will still resolve the attempt by querying
    }
  }
  await d.from('webhook_events').update({ processed_at: new Date().toISOString(), error }).eq('provider', provider).eq('event_id', eventId);
  return result;
}
