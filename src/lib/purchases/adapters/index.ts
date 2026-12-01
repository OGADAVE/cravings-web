import 'server-only';
import type { PurchaseAdapter, PurchaseService } from '../types';
import { vtpass } from './vtpass';
import { inlomax } from './inlomax';
import { vtung } from './vtung';
import { termii } from './termii';
import { ebulksms } from './ebulksms';

/**
 * THE registry. To add a provider: write its adapter file (see ebulksms.ts for the smallest one), import it here and
 * add it to this list. It then appears in the admin dashboard on its own: no other file needs to change.
 * An adapter is only used when its credentials are present. No credentials, no purchases: nothing is ever simulated.
 */
const ADAPTERS: PurchaseAdapter[] = [vtpass, inlomax, vtung, termii, ebulksms];

export function getAdapter(code: string): PurchaseAdapter | null {
  const a = ADAPTERS.find((x) => x.code === code);
  return a && a.isConfigured() ? a : null;
}

/** Every integrated provider, whether or not its keys are set yet. For the admin screens. */
export const listAdapters = () =>
  ADAPTERS.map((a) => ({ code: a.code, label: a.label, supports: a.supports as PurchaseService[], configured: a.isConfigured(), senderIdSync: Boolean(a.senderIdSync), hasBalance: Boolean(a.getBalance) }));
