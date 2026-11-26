'use client';

import { useState } from 'react';

const quick = [1000, 5000, 10000, 20000];

export function FundWallet({ min, max }: { min: number; max: number }) {
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(amount);
    if (!Number.isInteger(n) || n < min || n > max) {
      setError(`Enter a whole amount between ₦${min.toLocaleString()} and ₦${max.toLocaleString()}.`);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/paystack/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: n }),
      });
      const json = await res.json();
      if (!res.ok || !json.url) throw new Error(json.error ?? 'Could not start the payment.');
      window.location.assign(json.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the payment.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form fund">
      <label className="field"><span>Amount to add (₦)</span>
        <input className="input" inputMode="numeric" value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="5000" />
      </label>
      <div className="chips" role="group" aria-label="Quick amounts">
        {quick.map((q) => (
          <button type="button" key={q} className="chip" onClick={() => setAmount(String(q))}>
            ₦{q.toLocaleString()}
          </button>
        ))}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Opening Paystack…' : 'Add money'}</button>
    </form>
  );
}
