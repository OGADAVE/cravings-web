export const formatNGN = (n: number | string) =>
  new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format(Number(n));

export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** Accepts 0803..., 803..., +234803..., 234803... and returns 0803XXXXXXX, or null if invalid. */
export function normalizeNigerianPhone(input: string): string | null {
  let p = input.replace(/[\s\-()]/g, '');
  if (p.startsWith('+234')) p = '0' + p.slice(4);
  else if (p.startsWith('234')) p = '0' + p.slice(3);
  else if (/^[789]\d{9}$/.test(p)) p = '0' + p;
  return /^0[789][01]\d{8}$/.test(p) ? p : null;
}

export const newReference = (prefix = 'CRV') =>
  `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`;
