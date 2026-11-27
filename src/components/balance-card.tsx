'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from './icons';

type Wallet = { currency: string; balance: number };
const KEY = 'crv-hide-balance';

const label = (c: string) => (c === 'NGN' ? 'Naira' : c === 'REFERRAL' ? 'Referral earnings' : c);

export function BalanceCard({ wallets }: { wallets: Wallet[] }) {
  const [currency, setCurrency] = useState('NGN');
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    try { setHidden(localStorage.getItem(KEY) === '1'); } catch { /* private mode: keep default */ }
  }, []);
  const toggle = () => {
    setHidden((h) => {
      try { localStorage.setItem(KEY, h ? '0' : '1'); } catch { /* ignore */ }
      return !h;
    });
  };

  const current = wallets.find((w) => w.currency === currency) ?? { currency: 'NGN', balance: 0 };
  const shown = hidden
    ? '••••••'
    : current.currency === 'NGN' || current.currency === 'REFERRAL'
      ? `₦${current.balance.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : `${current.balance.toLocaleString('en-US', { maximumFractionDigits: 8 })} ${current.currency}`;
  const options = wallets.some((w) => w.currency === 'NGN') ? wallets : [{ currency: 'NGN', balance: 0 }, ...wallets];

  return (
    <section className="bal-card" aria-label="Wallet balance">
      <div className="balance-ring" aria-hidden="true" />
      <div className="bal-top">
        <p className="bal-label"><span className="chip-icon"><Icon name="wallet" /></span>Total balance</p>
        <div className="bal-tools">
          <button type="button" className="icon-btn" onClick={toggle} aria-label={hidden ? 'Show balance' : 'Hide balance'} aria-pressed={hidden}>
            <Icon name={hidden ? 'eye-off' : 'eye'} />
          </button>
          <select className="cur-select" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Wallet currency">
            {options.map((w) => <option key={w.currency} value={w.currency}>{label(w.currency)}{w.currency === 'NGN' ? ' (NGN)' : ''}</option>)}
          </select>
        </div>
      </div>
      <p className="bal-amount" aria-live="polite">{shown}</p>
      <div className="bal-actions">
        <Link className="btn" href="/dashboard/wallet"><Icon name="plus" />Top up</Link>
        {current.currency === 'NGN'
          ? <Link className="btn-ghost" href="/dashboard/wallet/withdraw"><Icon name="bank" />Withdraw</Link>
          : <Link className="btn-ghost" href="/dashboard/crypto/transfers"><Icon name="coin" />Deposit or withdraw</Link>}
      </div>
    </section>
  );
}
