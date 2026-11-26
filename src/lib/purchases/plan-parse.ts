import type { Network } from './types';

export function parseSizeMb(text: string): number | undefined {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  return Math.round(unit === 'TB' ? n * 1_000_000 : unit === 'GB' ? n * 1000 : n);
}

export function parseValidityDays(text: string): number | undefined {
  const t = text.toLowerCase();
  const d = t.match(/(\d+)\s*(?:day|days|d)\b/);
  if (d) return parseInt(d[1], 10);
  const w = t.match(/(\d+)\s*(?:week|weeks|wk)\b/);
  if (w) return parseInt(w[1], 10) * 7;
  const mo = t.match(/(\d+)\s*(?:month|months|mo)\b/);
  if (mo) return parseInt(mo[1], 10) * 30;
  if (/\b(daily|24\s*hours?|1\s*day)\b/.test(t)) return 1;
  if (/\bweekly\b/.test(t)) return 7;
  if (/\bmonthly\b/.test(t)) return 30;
  return undefined;
}

export function normalizePlanType(text: string): string {
  const t = text.toUpperCase();
  if (t.includes('SME')) return 'sme';
  if (t.includes('CORPORATE')) return 'corporate';
  if (t.includes('GIFT')) return 'gifting';
  if (t.includes('DIRECT')) return 'direct';
  return 'standard';
}

export function toNetwork(text: string): Network | undefined {
  const t = text.toLowerCase();
  if (t.includes('mtn')) return 'mtn';
  if (t.includes('glo')) return 'glo';
  if (t.includes('airtel')) return 'airtel';
  if (t.includes('9mobile') || t.includes('etisalat') || t.includes('t2mobile')) return '9mobile';
  return undefined;
}

export const sizeLabel = (mb: number) => (mb >= 1000 ? `${+(mb / 1000).toFixed(2)}GB` : `${mb}MB`);
