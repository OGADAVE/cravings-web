export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export const siteUrl = () => process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

export const depositLimits = () => ({
  min: Number(process.env.DEPOSIT_MIN_NGN ?? 100),
  max: Number(process.env.DEPOSIT_MAX_NGN ?? 1_000_000),
});
