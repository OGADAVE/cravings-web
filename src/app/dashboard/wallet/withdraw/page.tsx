import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { listBanks } from '@/lib/paystack';
import { dailyLimitFor, loadWithdrawalConfig } from '@/lib/withdrawals';
import { WithdrawForm } from '@/components/withdraw-form';
import { formatNGN } from '@/lib/format';

export const metadata = { title: 'Withdraw' };

export default async function WithdrawPage() {
  const user = await requireUser();
  const supabase = await createClient();
  const cfg = await loadWithdrawalConfig();

  const [{ data: profile }, { data: wallet }, { data: saved }, { data: today }] = await Promise.all([
    supabase.from('profiles').select('kyc_tier').eq('id', user.id).maybeSingle(),
    supabase.from('wallets').select('balance, locked_balance').eq('user_id', user.id).eq('currency', 'NGN').maybeSingle(),
    supabase.from('saved_bank_accounts').select('id, bank_code, bank_name, account_number, account_name').order('last_used_at', { ascending: false }).limit(5),
    supabase.from('bank_withdrawals').select('amount, status, created_at').neq('status', 'failed').gte('created_at', new Date(Date.now() - 36 * 3600_000).toISOString()),
  ]);
  const tier = Number(profile?.kyc_tier ?? 0);
  const balance = Number(wallet?.balance ?? 0) - Number(wallet?.locked_balance ?? 0);

  // Lagos calendar day, matching the database's daily limit check.
  const lagosDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(d);
  const usedToday = (today ?? []).filter((w) => lagosDay(new Date(w.created_at)) === lagosDay(new Date())).reduce((n, w) => n + Number(w.amount), 0);
  const limit = dailyLimitFor(cfg, tier);

  let banks: { name: string; code: string }[] = [];
  let bankError = false;
  try { banks = await listBanks(); } catch { bankError = true; }

  return (
    <>
      <h1>Withdraw to your bank</h1>
      <p className="muted"><Link href="/dashboard/wallet">Back to wallet</Link></p>
      {!cfg.enabled ? (
        <p className="empty">Withdrawals are not available right now. Please check back soon.</p>
      ) : tier < cfg.minTier ? (
        <p className="banner">Withdrawals need verification Tier {cfg.minTier}. You are at Tier {tier}. <Link href="/dashboard/verification">Verify your identity</Link></p>
      ) : bankError ? (
        <p className="empty">We could not load the bank list. Please try again in a moment.</p>
      ) : (
        <>
          <p className="muted">Money goes only to a bank account in your own name. Between {formatNGN(cfg.min)} and {formatNGN(cfg.max)} each time.</p>
          <WithdrawForm banks={banks} saved={saved ?? []} min={cfg.min} max={cfg.max} fee={{ type: cfg.feeType, value: cfg.feeValue }}
            balance={balance} remainingToday={limit === null ? null : Math.max(limit - usedToday, 0)} />
        </>
      )}
    </>
  );
}
