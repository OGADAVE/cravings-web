import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

export async function ensureWallet(userId: string, currency: string): Promise<string> {
  const { data, error } = await createAdminClient().rpc('ensure_wallet', {
    p_user_id: userId,
    p_currency: currency,
  });
  if (error || !data) throw new Error(`ensure_wallet failed: ${error?.message ?? 'no id returned'}`);
  return data as string;
}

/**
 * The ONLY way balances change. Idempotent per (wallet, referenceType, referenceId, direction):
 * calling twice with the same reference returns the original balance without posting again.
 */
export async function postLedgerEntry(args: {
  walletId: string;
  direction: 'debit' | 'credit';
  amount: number;
  referenceType: string;
  referenceId: string;
  memo?: string;
}): Promise<number> {
  const { data, error } = await createAdminClient().rpc('post_ledger_entry', {
    p_wallet_id: args.walletId,
    p_direction: args.direction,
    p_amount: args.amount,
    p_reference_type: args.referenceType,
    p_reference_id: args.referenceId,
    p_memo: args.memo ?? null,
  });
  if (error) throw new Error(error.message);
  return Number(data);
}
