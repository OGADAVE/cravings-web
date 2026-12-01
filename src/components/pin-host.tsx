'use client';

import { useEffect, useRef, useState } from 'react';
import { registerPinHost, type Waiter } from '@/lib/pin-client';

/** The PIN box. Mounted once in the app frame; any form can summon it through postJson. */
export function PinHost() {
  const [w, setW] = useState<Waiter | null>(null);
  const [pin, setPin] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    registerPinHost((next) => { setPin(''); setW(next); });
    return () => registerPinHost(null);
  }, []);
  useEffect(() => { if (w) input.current?.focus(); }, [w]);
  useEffect(() => {
    if (!w) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!w) return null;
  function finish(value: string | null) { w!.resolve(value); setW(null); setPin(''); }

  return (
    <div className="pin-overlay" role="dialog" aria-modal="true" aria-labelledby="pin-title">
      <form className="pin-box" onSubmit={(e) => { e.preventDefault(); if (/^\d{4}$/.test(pin)) finish(pin); }}>
        <h2 id="pin-title" style={{ margin: 0 }}>Enter your PIN</h2>
        <p className="muted">Your 4-digit transaction PIN confirms this is really you.</p>
        <input ref={input} className="input pin-input" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="Transaction PIN" />
        {w.message && <p className="form-error" role="alert">{w.message}</p>}
        <div className="status-actions">
          <button className="btn" disabled={pin.length !== 4}>Confirm</button>
          <button type="button" className="btn-ghost" onClick={() => finish(null)}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
