'use client';

import { useState } from 'react';

export function ReferralClaim({ balance, minClaim }: { balance: number; minClaim: number }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const can = balance > 0 && balance >= minClaim;

  async function claim() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/referrals/claim', { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (res.ok) { setMsg({ ok: true, text: `₦${Number(j.moved).toLocaleString('en-NG')} moved to your wallet.` }); setTimeout(() => window.location.reload(), 1200); }
      else setMsg({ ok: false, text: j.error ?? 'Could not move your earnings.' });
    } catch { setMsg({ ok: false, text: 'Could not reach the server. Check your connection.' }); }
    setBusy(false);
  }

  return (
    <div style={{ display: 'grid', gap: '0.5rem', justifyItems: 'start' }}>
      <button className="btn btn-sm" onClick={claim} disabled={busy || !can}>{busy ? 'Moving…' : 'Move to my wallet'}</button>
      {!can && balance > 0 && <p className="muted">You can move earnings once you have at least ₦{minClaim.toLocaleString('en-NG')}.</p>}
      {msg && <p className={msg.ok ? 'form-note' : 'form-error'} role="status">{msg.text}</p>}
    </div>
  );
}
