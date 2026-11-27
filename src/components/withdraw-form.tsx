'use client';

import { useEffect, useState } from 'react';
import { StatusTracker, type Order } from './purchase-forms';

type Bank = { name: string; code: string };
export type SavedAccount = { id: string; bank_code: string; bank_name: string; account_number: string; account_name: string };
type Verified = { accountName: string; bankName: string; token: string };

const naira = (n: number) => `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

async function call<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data: j as T } : { ok: false, error: j.error ?? 'Something went wrong.' };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.' };
  }
}

export function WithdrawForm({ banks, saved, min, max, fee, balance, remainingToday }: {
  banks: Bank[]; saved: SavedAccount[]; min: number; max: number; fee: { type: 'flat' | 'percent'; value: number }; balance: number; remainingToday: number | null;
}) {
  const [bankCode, setBankCode] = useState('');
  const [account, setAccount] = useState('');
  const [v, setV] = useState<Verified | null>(null);
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  const n = Number(amount);
  const feeAmt = Number.isFinite(n) && n > 0 ? Math.round((fee.type === 'flat' ? fee.value : (n * fee.value) / 100) * 100) / 100 : 0;
  const total = n > 0 ? n + feeAmt : 0;

  const reset = () => { setV(null); setError(null); };

  async function verify(code = bankCode, number = account) {
    setError(null); setBusy(true);
    const r = await call<Verified>('/api/withdrawals/verify', { bankCode: code, accountNumber: number });
    setBusy(false);
    if (r.ok) setV(r.data); else setError(r.error);
  }

  // Verify automatically once a saved account is picked, or when a typed number reaches 10 digits.
  function pick(s: SavedAccount) {
    setBankCode(s.bank_code); setAccount(s.account_number); setV(null); // the effect below verifies it
  }
  useEffect(() => {
    if (account.length === 10 && bankCode && !v && !busy) void verify();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, bankCode]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (!v) return setError('Verify the account first.');
    if (!Number.isInteger(n) || n < min || n > max) return setError(`Enter a whole amount between ${naira(min)} and ${naira(max)}.`);
    if (remainingToday !== null && n > remainingToday) return setError(`You can withdraw ${naira(remainingToday)} more today.`);
    if (total > balance) return setError('Your wallet balance is too low for this amount plus the fee.');
    setBusy(true);
    const r = await call<{ id: string; status: string }>('/api/withdrawals', { bankCode, accountNumber: account, amount: n, verification: v.token, idempotencyKey: key });
    setBusy(false);
    if (r.ok) setOrder({ id: r.data.id, status: r.data.status === 'success' ? 'delivered' : r.data.status === 'failed' ? 'refunded' : 'processing' });
    else setError(r.error);
  }

  if (order && v) {
    return <StatusTracker order={order} endpoint={(id) => `/api/withdrawals/${id}`} doneLabel="Make another withdrawal"
      summary={`${naira(n)} to ${v.accountName}, ${v.bankName}. Your bank can take a few minutes to show it.`}
      onDone={() => { setOrder(null); setV(null); setAmount(''); setAccount(''); setKey(crypto.randomUUID()); }} />;
  }

  return (
    <form onSubmit={submit} className="form fund">
      {saved.length > 0 && (
        <fieldset className="field">
          <legend>Saved accounts</legend>
          <div className="choices">
            {saved.map((s) => (
              <button type="button" key={s.id} className="chip" onClick={() => pick(s)}>{s.bank_name} · {s.account_number.slice(-4)}</button>
            ))}
          </div>
        </fieldset>
      )}
      <label className="field"><span>Bank</span>
        <select className="input" value={bankCode} onChange={(e) => { setBankCode(e.target.value); reset(); }} required>
          <option value="">Choose your bank</option>
          {banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
        </select>
      </label>
      <label className="field"><span>Account number</span>
        <input className="input" inputMode="numeric" maxLength={10} value={account} onChange={(e) => { setAccount(e.target.value.replace(/\D/g, '')); reset(); }} required />
      </label>

      {busy && !v && <p className="muted" role="status">Checking the account…</p>}
      {v && (
        <div className="verified" role="status">
          <p className="muted">Account name</p>
          <p className="verified-name">{v.accountName}</p>
          <p className="muted">{v.bankName}</p>
        </div>
      )}
      {!v && !busy && account.length === 10 && bankCode && error && <button type="button" className="btn-ghost" onClick={() => verify()}>Try again</button>}

      {v && (
        <>
          <label className="field"><span>Amount (₦)</span>
            <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder={String(min)} required />
          </label>
          <p className="muted">
            {fee.value > 0 ? `Fee ${naira(feeAmt)} · ` : ''}Total taken {naira(total)} · Wallet balance {naira(balance)}
            {remainingToday !== null ? ` · You can withdraw ${naira(Math.max(remainingToday, 0))} more today` : ''}
          </p>
        </>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {v && <button className="btn" disabled={busy || !(n > 0)}>{busy ? 'Sending…' : `Withdraw ${n > 0 ? naira(n) : ''}`}</button>}
    </form>
  );
}
