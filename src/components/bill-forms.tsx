'use client';

import { useMemo, useState } from 'react';
import { naira, StatusTracker, submitPurchase, type Order } from './purchase-forms';
import { smsSegments } from '@/lib/purchases/sms-text';

type Option = { code: string; name: string };
export type FeeConfig = { type: 'flat' | 'percent'; value: number };
const feeFor = (f: FeeConfig, amount: number) => Math.round((f.type === 'flat' ? f.value : (amount * f.value) / 100) * 100) / 100;

async function verify(body: Record<string, unknown>): Promise<{ ok: true; customerName: string; address: string | null; minAmount: number | null; token: string } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...j } : { ok: false, error: j.error ?? 'Could not verify. Try again.' };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.' };
  }
}

type Verified = { customerName: string; address: string | null; minAmount: number | null; token: string };

export function ElectricityForm({ discos, min, max, feeCfg, balance }: { discos: Option[]; min: number; max: number; feeCfg: FeeConfig; balance: number }) {
  const [disco, setDisco] = useState(discos[0]?.code ?? '');
  const [meterType, setMeterType] = useState<'prepaid' | 'postpaid'>('prepaid');
  const [meter, setMeter] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [v, setV] = useState<Verified | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  const reset = () => { setV(null); setError(null); };
  const n = Number(amount);
  const fee = Number.isFinite(n) ? feeFor(feeCfg, n) : 0;
  const total = Number.isFinite(n) ? n + fee : 0;

  async function check(e: React.FormEvent) {
    e.preventDefault(); setError(null); setBusy(true);
    const r = await verify({ service: 'electricity', disco, meterType, meterNumber: meter.trim() });
    setBusy(false);
    if (r.ok) setV(r); else setError(r.error);
  }
  async function pay(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const floor = Math.max(min, v?.minAmount ?? 0);
    if (!Number.isInteger(n) || n < floor || n > max) return setError(`Enter an amount between ${naira(floor)} and ${naira(max)}.`);
    if (total > balance) return setError('Your wallet balance is too low. Add money first.');
    setBusy(true);
    const r = await submitPurchase({ service: 'electricity', disco, meterType, meterNumber: meter.trim(), amount: n, phone, verification: v!.token, idempotencyKey: key });
    setBusy(false);
    if (r.order) setOrder(r.order); else setError(r.error ?? 'Something went wrong.');
  }

  if (order) {
    return <StatusTracker order={order} summary={`${naira(n)} of electricity for meter ${meter}.`}
      onDone={() => { setOrder(null); setV(null); setAmount(''); setKey(crypto.randomUUID()); }} />;
  }
  return (
    <form onSubmit={v ? pay : check} className="form fund">
      <label className="field"><span>Electricity company</span>
        <select className="input" value={disco} onChange={(e) => { setDisco(e.target.value); reset(); }}>
          {discos.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
        </select>
      </label>
      <fieldset className="field">
        <legend>Meter type</legend>
        <div className="choices">
          {(['prepaid', 'postpaid'] as const).map((t) => (
            <label key={t} className="choice"><input type="radio" name="mt" checked={meterType === t} onChange={() => { setMeterType(t); reset(); }} /><span>{t === 'prepaid' ? 'Prepaid' : 'Postpaid'}</span></label>
          ))}
        </div>
      </fieldset>
      <label className="field"><span>Meter number</span>
        <input className="input" inputMode="numeric" value={meter} onChange={(e) => { setMeter(e.target.value.replace(/\D/g, '')); reset(); }} required />
      </label>

      {!v ? (
        <>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn" disabled={busy || meter.length < 6}>{busy ? 'Checking…' : 'Verify meter'}</button>
        </>
      ) : (
        <>
          <div className="verified" role="status">
            <p className="muted">Meter belongs to</p>
            <p className="verified-name">{v.customerName}</p>
            {v.address && <p className="muted">{v.address}</p>}
          </div>
          <label className="field"><span>Amount (₦)</span>
            <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="5000" required />
          </label>
          <label className="field"><span>Your phone number (for the receipt)</span>
            <input className="input" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0803 123 4567" required />
          </label>
          <p className="muted">{fee > 0 ? `Service fee ${naira(fee)}. ` : ''}Total {naira(total)} · Wallet balance {naira(balance)}</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : `Pay ${naira(total)}`}</button>
          <button type="button" className="btn-ghost" onClick={reset}>This is not my meter</button>
        </>
      )}
    </form>
  );
}

export function BettingForm({ operators, min, max, feeCfg, balance }: { operators: Option[]; min: number; max: number; feeCfg: FeeConfig; balance: number }) {
  const [operator, setOperator] = useState(operators[0]?.code ?? '');
  const [account, setAccount] = useState('');
  const [amount, setAmount] = useState('');
  const [age, setAge] = useState(false);
  const [v, setV] = useState<Verified | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  const reset = () => { setV(null); setError(null); };
  const n = Number(amount);
  const fee = Number.isFinite(n) ? feeFor(feeCfg, n) : 0;
  const total = Number.isFinite(n) ? n + fee : 0;
  const opName = operators.find((o) => o.code === operator)?.name ?? operator;

  async function check(e: React.FormEvent) {
    e.preventDefault(); setError(null); setBusy(true);
    const r = await verify({ service: 'betting', operator, accountId: account.trim() });
    setBusy(false);
    if (r.ok) setV(r); else setError(r.error);
  }
  async function pay(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (!age) return setError('Please confirm you are 18 or older.');
    if (!Number.isInteger(n) || n < min || n > max) return setError(`Enter an amount between ${naira(min)} and ${naira(max)}.`);
    if (total > balance) return setError('Your wallet balance is too low. Add money first.');
    setBusy(true);
    const r = await submitPurchase({ service: 'betting', operator, accountId: account.trim(), amount: n, verification: v!.token, ageConfirmed: age, idempotencyKey: key });
    setBusy(false);
    if (r.order) setOrder(r.order); else setError(r.error ?? 'Something went wrong.');
  }

  if (order) {
    return <StatusTracker order={order} summary={`${naira(n)} sent to your ${opName} account.`}
      onDone={() => { setOrder(null); setV(null); setAmount(''); setKey(crypto.randomUUID()); }} />;
  }
  return (
    <form onSubmit={v ? pay : check} className="form fund">
      <label className="field"><span>Betting platform</span>
        <select className="input" value={operator} onChange={(e) => { setOperator(e.target.value); reset(); }}>
          {operators.map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}
        </select>
      </label>
      <label className="field"><span>Account ID</span>
        <input className="input" value={account} onChange={(e) => { setAccount(e.target.value); reset(); }} required />
      </label>
      {!v ? (
        <>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn" disabled={busy || account.trim().length < 3}>{busy ? 'Checking…' : 'Verify account'}</button>
        </>
      ) : (
        <>
          <div className="verified" role="status">
            <p className="muted">Account name</p>
            <p className="verified-name">{v.customerName}</p>
          </div>
          <label className="field"><span>Amount (₦)</span>
            <input className="input" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="1000" required />
          </label>
          <label className="check"><input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} /> I am 18 or older</label>
          <p className="muted">{fee > 0 ? `Service fee ${naira(fee)}. ` : ''}Total {naira(total)} · Wallet balance {naira(balance)}</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : `Fund for ${naira(total)}`}</button>
          <button type="button" className="btn-ghost" onClick={reset}>This is not my account</button>
        </>
      )}
    </form>
  );
}

export type SenderOption = { senderId: string; status: 'approved' | 'pending' | 'rejected' };

export function SmsForm({ senders, unitPrice, balance, maxRecipients }: { senders: string[]; unitPrice: number; balance: number; maxRecipients: number }) {
  const [sender, setSender] = useState(senders[0] ?? '');
  const [message, setMessage] = useState('');
  const [numbers, setNumbers] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);

  const recipients = useMemo(() => numbers.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean), [numbers]);
  const seg = smsSegments(message);
  const cost = Math.round(seg.segments * recipients.length * unitPrice * 100) / 100;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (recipients.length === 0) return setError('Add at least one phone number.');
    if (recipients.length > maxRecipients) return setError(`You can send to ${maxRecipients} numbers at a time.`);
    if (cost > balance) return setError('Your wallet balance is too low. Add money first.');
    setBusy(true);
    const r = await submitPurchase({ service: 'bulk_sms', senderId: sender, message, recipients, idempotencyKey: key });
    setBusy(false);
    if (r.order) setOrder(r.order); else setError(r.error ?? 'Something went wrong.');
  }

  if (order) {
    return <StatusTracker order={order} summary={`Your message is on its way to ${recipients.length} number${recipients.length === 1 ? '' : 's'}.`}
      onDone={() => { setOrder(null); setMessage(''); setNumbers(''); setKey(crypto.randomUUID()); }} />;
  }
  return (
    <form onSubmit={submit} className="form fund">
      <label className="field"><span>Sender name</span>
        <select className="input" value={sender} onChange={(e) => setSender(e.target.value)}>
          {senders.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <label className="field"><span>Message</span>
        <textarea className="input" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} required />
        <span className="muted">{seg.length} characters · {seg.segments} SMS part{seg.segments === 1 ? '' : 's'} per number{seg.unicode ? ' (special characters in use)' : ''}</span>
      </label>
      <label className="field"><span>Phone numbers (separate with commas, spaces or new lines)</span>
        <textarea className="input" rows={4} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="08031234567, 08051234567" />
        <span className="muted">{recipients.length} entered · up to {maxRecipients} at a time · invalid and repeated numbers are dropped</span>
      </label>
      <p className="muted">Cost {naira(cost)} · Wallet balance {naira(balance)}. Messages already sent cannot be recalled.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn" disabled={busy || !message.trim() || recipients.length === 0}>{busy ? 'Sending…' : `Send for ${naira(cost)}`}</button>
    </form>
  );
}

export function SenderRequestForm() {
  const [senderId, setSenderId] = useState('');
  const [company, setCompany] = useState('');
  const [useCase, setUseCase] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(null); setBusy(true);
    try {
      const res = await fetch('/api/sms/sender-ids', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senderId, company, useCase }) });
      const j = await res.json().catch(() => ({}));
      if (res.ok) { setMsg({ ok: true, text: 'Request sent. Approval can take a few days; it will show here when it is ready.' }); setSenderId(''); setCompany(''); setUseCase(''); }
      else setMsg({ ok: false, text: j.error ?? 'Could not send your request.' });
    } catch { setMsg({ ok: false, text: 'Could not reach the server.' }); }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="form fund">
      <label className="field"><span>Sender name (3 to 11 letters or numbers)</span>
        <input className="input" value={senderId} onChange={(e) => setSenderId(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 11))} required />
      </label>
      <label className="field"><span>Business or organisation name</span>
        <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} required />
      </label>
      <label className="field"><span>What will you send?</span>
        <textarea className="input" rows={3} value={useCase} onChange={(e) => setUseCase(e.target.value)} placeholder="Delivery updates and promotions for my customers" required />
      </label>
      {msg && <p className={msg.ok ? 'form-note' : 'form-error'} role="status">{msg.text}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Request sender name'}</button>
    </form>
  );
}
