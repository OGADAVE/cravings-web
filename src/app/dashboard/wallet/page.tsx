import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { depositLimits } from '@/lib/env';
import { formatNGN } from '@/lib/format';
import { FundWallet } from '@/components/fund-wallet';

export const metadata = { title: 'Wallet' };

const RESULT: Record<string, { cls: string; text: string }> = {
  success: { cls: 'banner banner-ok', text: 'Payment confirmed. Your wallet has been credited.' },
  pending: { cls: 'banner', text: 'We are still confirming your payment. Your balance will update automatically once it clears.' },
  failed: { cls: 'banner banner-err', text: 'The payment did not go through and you were not charged. You can try again.' },
};

export default async function WalletPage({ searchParams }: { searchParams: Promise<{ funding?: string }> }) {
  const user = await requireUser();
  const { funding } = await searchParams;
  const supabase = await createClient();
  const { data: wallets } = await supabase.from('wallets').select('currency, balance, locked_balance')
    .eq('user_id', user.id).order('currency');
  const { min, max } = depositLimits();

  const ngn = wallets?.find((w) => w.currency === 'NGN');
  const others = (wallets ?? []).filter((w) => w.currency !== 'NGN');
  const result = funding ? RESULT[funding] : undefined;

  return (
    <>
      <h1>Wallet</h1>
      {result && <p className={result.cls} role="status">{result.text}</p>}

      <section className="balance" aria-label="Naira balance">
        <div className="balance-ring" aria-hidden="true" />
        <p className="balance-label">Available</p>
        <p className="balance-amount">
          {formatNGN(Number(ngn?.balance ?? 0) - Number(ngn?.locked_balance ?? 0))}
        </p>
      </section>

      <p style={{ marginTop: '1rem' }}><Link className="btn-ghost" href="/dashboard/wallet/withdraw">Withdraw to your bank</Link></p>

      <h2>Add money</h2>
      <p className="muted">Pay with card, bank transfer or USSD through Paystack.</p>
      <FundWallet min={min} max={max} />

      {others.length > 0 && (
        <>
          <h2>Crypto balances</h2>
          <ul className="rows">
            {others.map((w) => (
              <li key={w.currency}>
                <p className="rows-title">{w.currency}</p>
                <p>{Number(w.balance).toLocaleString('en-US', { maximumFractionDigits: 8 })}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
