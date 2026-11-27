'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

type Network = 'mtn' | 'glo' | 'airtel' | '9mobile';
const LABEL: Record<Network, string> = { mtn: 'MTN', glo: 'Glo', airtel: 'Airtel', '9mobile': '9mobile' };
export const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;

export type Order = { id: string; status: 'processing' | 'delivered' | 'refunded'; token?: string | null; units?: string | null };

function NetworkChoice({ networks, value, onChange }: { networks: Network[]; value: Network | null; onChange: (n: Network) => void }) {
  return (
    <fieldset className="field">
      <legend>Network</legend>
      <div className="choices">
        {networks.map((n) => (
          <label key={n} className="choice">
            <input type="radio" name="network" checked={value === n} onChange={() => onChange(n)} />
            <span>{LABEL[n]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function StatusTracker({ order, summary, onDone, endpoint, doneLabel = 'Make another purchase' }: { order: Order; summary: string; onDone: () => void; endpoint?: (id: string) => string; doneLabel?: string }) {
  const statusUrl = endpoint ? endpoint(order.id) : `/api/purchases/${order.id}`;
  const [info, setInfo] = useState<Order>(order);
  const [copied, setCopied] = useState(false);
  const status = info.status;

  useEffect(() => {
    if (status !== 'processing') return;
    let stopped = false;
    let tries = 0;
    const tick = async () => {
      if (stopped) return;
      tries += 1;
      try {
        const res = await fetch(statusUrl, { cache: 'no-store' });
        if (res.ok) {
          const json = (await res.json()) as Order;
          if (json.status !== 'processing') { setInfo(json); return; }
        }
      } catch { /* keep polling */ }
      setTimeout(tick, tries < 20 ? 3000 : 10000);
    };
    const t = setTimeout(tick, 2500);
    return () => { stopped = true; clearTimeout(t); };
  }, [statusUrl, status]);

  // A delivered electricity order may arrive without its token in the first reply; fetch it once.
  useEffect(() => {
    if (status !== 'delivered' || info.token !== undefined) return;
    fetch(statusUrl, { cache: 'no-store' }).then((r) => r.json()).then((j) => setInfo(j)).catch(() => null);
  }, [status, info.token, statusUrl]);

  const copy = {
    processing: { cls: 'banner', title: 'Processing your order', text: `${summary} This can take a minute. You can leave this page; we'll notify you when it's done.` },
    delivered: { cls: 'banner banner-ok', title: 'Done', text: summary },
    refunded: { cls: 'banner banner-err', title: 'Not completed, money returned', text: `We couldn't complete this order. The full amount is back in your wallet.` },
  }[status];

  return (
    <div className="status" role="status" aria-live="polite">
      <p className={copy.cls}><strong>{copy.title}.</strong> {copy.text}</p>
      {status === 'delivered' && info.token && (
        <div className="token">
          <p className="muted">Your electricity token{info.units ? ` (${info.units} units)` : ''}</p>
          <p className="token-code">{info.token}</p>
          <button type="button" className="btn-ghost" onClick={() => { navigator.clipboard?.writeText(info.token!.replace(/\s/g, '')); setCopied(true); }}>
            {copied ? 'Copied' : 'Copy token'}
          </button>
          <p className="muted">It is also saved on your receipt under History.</p>
        </div>
      )}
      <div className="status-actions">
        {status !== 'processing' && <button className="btn" onClick={onDone}>{doneLabel}</button>}
        <Link className="btn-ghost" href="/dashboard/transactions">View history</Link>
      </div>
    </div>
  );
}

export async function submitPurchase(body: Record<string, unknown>): Promise<{ order?: Order; error?: string; uncertain?: boolean }> {
  try {
    const res = await fetch('/api/purchases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return { order: { id: json.orderId, status: json.status === 'success' ? 'delivered' : json.status === 'failed' ? 'refunded' : 'processing' } };
    return { error: json.error ?? 'Something went wrong. Try again.' };
  } catch {
    // The request may have reached us. The same idempotency key makes a retry safe.
    return { error: "We couldn't confirm your order. Check your transactions, or tap Buy again: you will not be charged twice.", uncertain: true };
  }
}

export function AirtimeForm({ networks, min, max, balance }: { networks: Network[]; min: number; max: number; balance: number }) {
  const [network, setNetwork] = useState<Network | null>(networks[0] ?? null);
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(amount);
    if (!network) return setError('Choose a network.');
    if (!Number.isInteger(n) || n < min || n > max) return setError(`Enter an amount between ${naira(min)} and ${naira(max)}.`);
    if (n > balance) return setError('Your wallet balance is too low. Add money first.');
    setBusy(true);
    const r = await submitPurchase({ service: 'airtime', network, phone, amount: n, idempotencyKey: key });
    setBusy(false);
    if (r.order) setOrder(r.order); else setError(r.error ?? 'Something went wrong.');
  }

  if (order) {
    return <StatusTracker order={order} summary={`${naira(Number(amount))} airtime for ${phone}.`}
      onDone={() => { setOrder(null); setAmount(''); setKey(crypto.randomUUID()); }} />;
  }
  return (
    <form onSubmit={submit} className="form fund">
      <NetworkChoice networks={networks} value={network} onChange={setNetwork} />
      <label className="field"><span>Phone number</span>
        <input className="input" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 123 4567" required />
      </label>
      <label className="field"><span>Amount (₦)</span>
        <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="500" required />
      </label>
      <div className="chips" role="group" aria-label="Quick amounts">
        {[100, 200, 500, 1000, 2000].filter((q) => q >= min && q <= max).map((q) => (
          <button type="button" key={q} className="chip" onClick={() => setAmount(String(q))}>{naira(q)}</button>
        ))}
      </div>
      <p className="muted">Wallet balance: {naira(balance)}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Buy airtime'}</button>
    </form>
  );
}

export type PlanOption = { id: string; network: Network; name: string; price: number };

export function DataForm({ networks, plans, balance }: { networks: Network[]; plans: PlanOption[]; balance: number }) {
  const [network, setNetwork] = useState<Network | null>(networks[0] ?? null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  const visible = useMemo(() => plans.filter((p) => p.network === network), [plans, network]);
  const chosen = plans.find((p) => p.id === planId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!network || !chosen) return setError('Choose a data plan.');
    if (chosen.price > balance) return setError('Your wallet balance is too low. Add money first.');
    setBusy(true);
    const r = await submitPurchase({ service: 'data', network, phone, planId: chosen.id, idempotencyKey: key });
    setBusy(false);
    if (r.order) setOrder(r.order); else setError(r.error ?? 'Something went wrong.');
  }

  if (order && chosen) {
    return <StatusTracker order={order} summary={`${chosen.name} for ${phone}.`}
      onDone={() => { setOrder(null); setPlanId(null); setKey(crypto.randomUUID()); }} />;
  }
  return (
    <form onSubmit={submit} className="form fund">
      <NetworkChoice networks={networks} value={network} onChange={(n) => { setNetwork(n); setPlanId(null); }} />
      <fieldset className="field">
        <legend>Plan</legend>
        {visible.length === 0 ? <p className="empty">No plans available for this network right now.</p> : (
          <ul className="plans">
            {visible.map((p) => (
              <li key={p.id}>
                <label className="plan">
                  <input type="radio" name="plan" checked={planId === p.id} onChange={() => setPlanId(p.id)} />
                  <span className="plan-name">{p.name}</span>
                  <span className="plan-price">{naira(p.price)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <label className="field"><span>Phone number</span>
        <input className="input" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 123 4567" required />
      </label>
      <p className="muted">Wallet balance: {naira(balance)}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy || !chosen}>{busy ? 'Sending…' : chosen ? `Buy for ${naira(chosen.price)}` : 'Buy data'}</button>
    </form>
  );
}
