'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

const naira = (n: number) => `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
const units = (n: number, d: number) => n.toLocaleString('en-US', { maximumFractionDigits: Math.min(d, 8) });

async function post<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data: j as T } : { ok: false, error: j.error ?? 'Something went wrong.' };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.' };
  }
}

export type TradeAsset = { symbol: string; name: string; decimals: number; buyPrice: number | null; sellPrice: number | null; balance: number; canBuy: boolean; canSell: boolean };
type Quote = { id: string; asset: string; side: 'buy' | 'sell'; amountCrypto: number; amountNgn: number; feeNgn: number; totalNgn: number; rate: number; expiresAt: string };

export function TradeForm({ assets, ngnBalance }: { assets: TradeAsset[]; ngnBalance: number }) {
  const [symbol, setSymbol] = useState(assets[0]?.symbol ?? '');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [mode, setMode] = useState<'ngn' | 'crypto'>('ngn');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const asset = assets.find((a) => a.symbol === symbol);

  useEffect(() => {
    if (!quote) return;
    const tick = () => setLeft(Math.max(0, Math.ceil((new Date(quote.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [quote]);

  const clear = () => { setQuote(null); setError(null); };

  async function getPrice(e: React.FormEvent) {
    e.preventDefault(); setError(null); setDone(null);
    const n = Number(amount);
    if (!(n > 0)) return setError('Enter an amount.');
    setBusy(true);
    const r = await post<Quote>('/api/crypto/quote', { asset: symbol, side, mode, amount: n });
    setBusy(false);
    if (r.ok) setQuote(r.data); else setError(r.error);
  }

  async function confirm() {
    if (!quote) return;
    setBusy(true); setError(null);
    const r = await post<{ orderId: string }>('/api/crypto/confirm', { quoteId: quote.id });
    setBusy(false);
    if (r.ok) {
      setDone(`${quote.side === 'buy' ? 'Bought' : 'Sold'} ${units(quote.amountCrypto, 8)} ${quote.asset}.`);
      setQuote(null); setAmount('');
    } else setError(r.error);
  }

  if (done) {
    return (
      <div className="status" role="status">
        <p className="banner banner-ok"><strong>Done.</strong> {done}</p>
        <div className="status-actions">
          <button className="btn" onClick={() => { setDone(null); }}>Make another trade</button>
          <Link className="btn-ghost" href="/dashboard/transactions">View history</Link>
        </div>
      </div>
    );
  }

  if (quote) {
    const expired = left === 0;
    return (
      <div className="form fund">
        <div className="token">
          <p className="muted">{quote.side === 'buy' ? 'You buy' : 'You sell'}</p>
          <p className="verified-name">{units(quote.amountCrypto, 8)} {quote.asset}</p>
          <dl className="receipt" style={{ width: '100%' }}>
            <div><dt>Price</dt><dd>{naira(quote.rate)} per {quote.asset}</dd></div>
            <div><dt>Value</dt><dd>{naira(quote.amountNgn)}</dd></div>
            <div><dt>Fee</dt><dd>{naira(quote.feeNgn)}</dd></div>
            <div><dt>{quote.side === 'buy' ? 'You pay' : 'You receive'}</dt><dd><strong>{naira(quote.totalNgn)}</strong></dd></div>
          </dl>
          <p className="muted">{expired ? 'This price has expired.' : `Price held for ${left}s`}</p>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {expired
          ? <button className="btn" onClick={() => setQuote(null)}>Get a new price</button>
          : <button className="btn" onClick={confirm} disabled={busy}>{busy ? 'Confirming…' : `Confirm ${quote.side}`}</button>}
        <button className="btn-ghost" onClick={clear}>Cancel</button>
      </div>
    );
  }

  return (
    <form onSubmit={getPrice} className="form fund">
      <div className="choices" role="group" aria-label="Buy or sell">
        {(['buy', 'sell'] as const).map((s) => (
          <label key={s} className="choice"><input type="radio" name="side" checked={side === s} onChange={() => { setSide(s); clear(); }} /><span>{s === 'buy' ? 'Buy' : 'Sell'}</span></label>
        ))}
      </div>
      <label className="field"><span>Cryptocurrency</span>
        <select className="input" value={symbol} onChange={(e) => { setSymbol(e.target.value); clear(); }}>
          {assets.map((a) => <option key={a.symbol} value={a.symbol}>{a.name} ({a.symbol})</option>)}
        </select>
      </label>
      {asset && (
        <p className="muted">
          {side === 'buy'
            ? (asset.buyPrice ? `Buy price about ${naira(asset.buyPrice)} per ${asset.symbol}` : 'Price unavailable right now')
            : (asset.sellPrice ? `Sell price about ${naira(asset.sellPrice)} per ${asset.symbol}` : 'Price unavailable right now')}
          {' · '}You hold {units(asset.balance, asset.decimals)} {asset.symbol} and {naira(ngnBalance)}
        </p>
      )}
      <div className="choices" role="group" aria-label="Enter amount in">
        <label className="choice"><input type="radio" name="mode" checked={mode === 'ngn'} onChange={() => setMode('ngn')} /><span>Amount in ₦</span></label>
        <label className="choice"><input type="radio" name="mode" checked={mode === 'crypto'} onChange={() => setMode('crypto')} /><span>Amount in {symbol}</span></label>
      </div>
      <label className="field"><span>{mode === 'ngn' ? 'Amount (₦)' : `Amount (${symbol})`}</span>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} required />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy || !asset || (side === 'buy' ? !asset.canBuy : !asset.canSell)}>{busy ? 'Getting price…' : 'Get price'}</button>
    </form>
  );
}

export type TransferNetwork = { id: string; name: string; minAmount: number; requiresMemo: boolean; confirmations: number; address?: string; memo?: string | null };
export type TransferAsset = { symbol: string; name: string; decimals: number; balance: number; depositEnabled: boolean; withdrawEnabled: boolean; networks: TransferNetwork[] };

function useChoice(assets: TransferAsset[]) {
  const [symbol, setSymbol] = useState(assets[0]?.symbol ?? '');
  const asset = assets.find((a) => a.symbol === symbol);
  const [networkId, setNetworkId] = useState(asset?.networks[0]?.id ?? '');
  const network = asset?.networks.find((n) => n.id === networkId) ?? asset?.networks[0];
  return { symbol, asset, network, networkId: network?.id ?? '', setAsset: (s: string) => { setSymbol(s); setNetworkId(assets.find((a) => a.symbol === s)?.networks[0]?.id ?? ''); }, setNetworkId };
}

function Pickers({ c, assets }: { c: ReturnType<typeof useChoice>; assets: TransferAsset[] }) {
  return (
    <>
      <label className="field"><span>Cryptocurrency</span>
        <select className="input" value={c.symbol} onChange={(e) => c.setAsset(e.target.value)}>
          {assets.map((a) => <option key={a.symbol} value={a.symbol}>{a.name} ({a.symbol})</option>)}
        </select>
      </label>
      <label className="field"><span>Network</span>
        <select className="input" value={c.networkId} onChange={(e) => c.setNetworkId(e.target.value)}>
          {c.asset?.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>
    </>
  );
}

export function DepositForm({ assets }: { assets: TransferAsset[] }) {
  const c = useChoice(assets);
  const [amount, setAmount] = useState('');
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [copied, setCopied] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null); setBusy(true);
    const r = await post('/api/crypto/deposit', { asset: c.symbol, networkId: c.networkId, amount: Number(amount), txHash: hash.trim() });
    setBusy(false);
    if (r.ok) setOk(true); else setError(r.error);
  }

  if (ok) return <p className="banner banner-ok" role="status"><strong>Received.</strong> We will credit your balance once the transaction is confirmed on the network. You can follow it under History.</p>;
  if (!c.network?.address) return <p className="empty">No deposit address is available for this asset right now.</p>;
  return (
    <form onSubmit={submit} className="form fund">
      <Pickers c={c} assets={assets} />
      <div className="token">
        <p className="muted">Send only {c.symbol} on the {c.network.name} network to this address</p>
        <p className="token-code" style={{ fontSize: '1rem' }}>{c.network.address}</p>
        {c.network.memo && <p className="muted">Memo / tag: <strong>{c.network.memo}</strong> (required)</p>}
        <button type="button" className="btn-ghost" onClick={() => { navigator.clipboard?.writeText(c.network!.address!); setCopied(true); }}>{copied ? 'Copied' : 'Copy address'}</button>
        <p className="muted">Sending a different coin or using another network can lose your funds permanently. Minimum {c.network.minAmount} {c.symbol}.</p>
      </div>
      <label className="field"><span>Amount you sent ({c.symbol})</span>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} required />
      </label>
      <label className="field"><span>Transaction hash (ID)</span>
        <input className="input" value={hash} onChange={(e) => setHash(e.target.value)} required />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy || !(Number(amount) > 0) || hash.trim().length < 10}>{busy ? 'Submitting…' : 'I have sent it'}</button>
    </form>
  );
}

export function WithdrawForm({ assets }: { assets: TransferAsset[] }) {
  const c = useChoice(assets);
  const [amount, setAmount] = useState('');
  const [address, setAddress] = useState('');
  const [memo, setMemo] = useState('');
  const [fee, setFee] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    setFee(null);
    const n = Number(amount);
    if (!c.network || !(n > 0)) return;
    const t = setTimeout(async () => {
      const r = await post<{ fee: number }>('/api/crypto/withdraw', { asset: c.symbol, networkId: c.networkId, amount: n, address: 'x'.repeat(12), previewOnly: true });
      if (r.ok) setFee(r.data.fee);
    }, 400);
    return () => clearTimeout(t);
  }, [amount, c.symbol, c.networkId, c.network]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null); setBusy(true);
    const r = await post('/api/crypto/withdraw', { asset: c.symbol, networkId: c.networkId, amount: Number(amount), address: address.trim(), memo: memo.trim() || undefined });
    setBusy(false);
    if (r.ok) setOk(true); else setError(r.error);
  }

  if (ok) return <p className="banner banner-ok" role="status"><strong>Request received.</strong> Your balance has been reduced and we will send it shortly. If we cannot, it is returned to you in full. Follow it under History.</p>;
  if (!c.network) return <p className="empty">Withdrawals are not available for this asset right now.</p>;
  const total = Number(amount) > 0 ? Number(amount) + (fee ?? 0) : 0;
  return (
    <form onSubmit={submit} className="form fund">
      <Pickers c={c} assets={assets} />
      <label className="field"><span>Amount to send ({c.symbol})</span>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} required />
      </label>
      <label className="field"><span>Wallet address ({c.network.name})</span>
        <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" required />
      </label>
      {c.network.requiresMemo && (
        <label className="field"><span>Memo / tag</span><input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} required /></label>
      )}
      <p className="muted">
        You hold {units(c.asset?.balance ?? 0, c.asset?.decimals ?? 8)} {c.symbol}. Network fee {fee === null ? '…' : `${units(fee, 8)} ${c.symbol}`}
        {total > 0 && fee !== null ? ` · total taken ${units(total, 8)} ${c.symbol}` : ''}. Check the address and network carefully: crypto sent to a wrong address cannot be recovered.
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy || !(Number(amount) > 0) || address.trim().length < 10}>{busy ? 'Submitting…' : 'Request withdrawal'}</button>
    </form>
  );
}
