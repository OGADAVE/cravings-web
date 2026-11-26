import 'server-only';
import type { ProviderCode, PurchaseAdapter } from '../types';
import { vtpass } from './vtpass';
import { inlomax } from './inlomax';
import { vtung } from './vtung';
import { termii } from './termii';

/** An adapter is only available when its credentials are present. No credentials, no purchases: we never simulate. */
const configured: Record<ProviderCode, () => boolean> = {
  vtpass: () => Boolean(process.env.VTPASS_API_KEY && process.env.VTPASS_SECRET_KEY && process.env.VTPASS_PUBLIC_KEY),
  inlomax: () => Boolean(process.env.INLOMAX_API_KEY),
  vtung: () => Boolean(process.env.VTUNG_SECRET_KEY),
  termii: () => Boolean(process.env.TERMII_API_KEY),
};

const all: Record<ProviderCode, PurchaseAdapter> = { vtpass, inlomax, vtung, termii };

export function getAdapter(code: string): PurchaseAdapter | null {
  return code in all && configured[code as ProviderCode]() ? all[code as ProviderCode] : null;
}

export const configuredProviderCodes = () => (Object.keys(all) as ProviderCode[]).filter((c) => configured[c]());
