import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * A sender name must be registered with each SMS provider before that provider can send with it, so every sender
 * carries the list of providers it is approved on. Routing only tries those providers.
 */
export async function smsDefaults(): Promise<{ sender: string; providers: string[] }> {
  const { data } = await createAdminClient().from('app_settings').select('value').eq('key', 'sms').maybeSingle();
  const v = (data?.value ?? {}) as { default_sender?: string; default_providers?: string[] };
  const sender = (v.default_sender ?? '').trim();
  if (sender) return { sender, providers: Array.isArray(v.default_providers) ? v.default_providers : [] };
  // Older setups: a default sender in the environment, registered on Termii.
  const envSender = (process.env.SMS_DEFAULT_SENDER ?? '').trim();
  return envSender ? { sender: envSender, providers: ['termii'] } : { sender: '', providers: [] };
}

/** Providers that may send with this sender name for this customer. Empty means the name cannot be used. */
export async function senderProviders(userId: string, senderId: string): Promise<string[]> {
  const def = await smsDefaults();
  if (def.sender && senderId === def.sender) return def.providers;
  const { data } = await createAdminClient().from('sms_sender_ids').select('status, approved_providers').eq('user_id', userId).eq('sender_id', senderId).maybeSingle();
  return data?.status === 'approved' && Array.isArray(data.approved_providers) ? data.approved_providers : [];
}
