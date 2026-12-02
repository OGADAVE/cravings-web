'use client';

import { useState } from 'react';
import { ASSET_PRESETS } from '@/lib/crypto/presets';

type Asset = {
  symbol: string; name: string; decimals: number; pricing_mode: 'market' | 'manual'; ref_symbol: string | null; manual_usd_price: number | null;
  buy_rate_ngn: number | null; sell_rate_ngn: number | null; buy_margin_percent: number; sell_margin_percent: number;
  min_order_ngn: number | null; max_order_ngn: number | null;
  is_enabled: boolean; buy_enabled: boolean; sell_enabled: boolean; deposit_enabled: boolean; withdraw_enabled: boolean;
};

/** Adds or edits a coin. Fields change with the pricing method, and USDT is forced to manual rates (everything else is priced from it). */
export function AssetForm({ action, editing, hasUsdt }: { action: (fd: FormData) => void | Promise<void>; editing: Asset | null; hasUsdt: boolean }) {
  const [symbol, setSymbol] = useState(editing?.symbol ?? (hasUsdt ? '' : 'USDT'));
  const [name, setName] = useState(editing?.name ?? (hasUsdt ? '' : 'Tether'));
  const [decimals, setDecimals] = useState(String(editing?.decimals ?? (hasUsdt ? 8 : 6)));
  const [mode, setMode] = useState<'manual' | 'market'>(editing?.pricing_mode ?? (hasUsdt ? 'market' : 'manual'));
  const [ref, setRef] = useState(editing?.ref_symbol ?? '');
  const [buy, setBuy] = useState(editing?.buy_rate_ngn?.toString() ?? '');
  const [sell, setSell] = useState(editing?.sell_rate_ngn?.toString() ?? '');

  const isUsdt = symbol.toUpperCase() === 'USDT';
  const effective = isUsdt ? 'manual' : mode;
  const badSpread = effective === 'manual' && Number(buy) > 0 && Number(sell) > 0 && Number(sell) >= Number(buy);
  const pick = (p: (typeof ASSET_PRESETS)[number]) => { setSymbol(p.symbol); setName(p.name); setDecimals(String(p.decimals)); setMode(p.mode); setRef(p.ref); };

  return (
    <form action={action} className="panel" key={editing?.symbol ?? 'new'}>
      <h3 className="sub" style={{ margin: 0 }}>{editing ? `Edit ${editing.symbol}` : 'Add a coin'}</h3>

      {!editing && (
        <div>
          <p className="muted" style={{ marginBottom: '0.5rem' }}>Start from a common coin, or type your own:</p>
          <div className="choices">
            {ASSET_PRESETS.filter((p) => !(p.symbol !== 'USDT' && !hasUsdt)).map((p) => (
              <button type="button" key={p.symbol} className="chip" onClick={() => pick(p)}>{p.name} ({p.symbol})</button>
            ))}
          </div>
          {!hasUsdt && <p className="muted" style={{ marginTop: '0.5rem' }}>Add USDT first. Every other coin&apos;s naira price is built from your USDT rates.</p>}
        </div>
      )}

      <div className="grid">
        <label className="field"><span>Symbol</span><input className="input" name="symbol" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} readOnly={Boolean(editing)} placeholder="USDT" required /></label>
        <label className="field"><span>Name shown to customers</span><input className="input" name="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Tether" required /></label>
        <label className="field"><span>Decimal places</span><input className="input" type="number" name="decimals" min={0} max={18} value={decimals} onChange={(e) => setDecimals(e.target.value)} /></label>
        <div className="field">
          <span>How is the price set?</span>
          <input type="hidden" name="pricing_mode" value={effective} />
          <select className="input" value={effective} disabled={isUsdt} onChange={(e) => setMode(e.target.value as 'manual' | 'market')} aria-label="Pricing method">
            <option value="manual">I set the naira rates myself</option>
            <option value="market">Live market price, in naira through my USDT rates</option>
          </select>
          {isUsdt && <span className="muted">USDT is always priced by you.</span>}
        </div>
      </div>

      {effective === 'manual' ? (
        <>
          <div className="grid">
            <label className="field"><span>Customers PAY this to buy 1 {symbol || 'coin'} (₦)</span><input className="input" type="number" step="any" min={0} name="buy_rate_ngn" value={buy} onChange={(e) => setBuy(e.target.value)} required /></label>
            <label className="field"><span>Customers GET this when they sell 1 {symbol || 'coin'} (₦)</span><input className="input" type="number" step="any" min={0} name="sell_rate_ngn" value={sell} onChange={(e) => setSell(e.target.value)} required /></label>
          </div>
          <p className={badSpread ? 'form-error' : 'muted'} role={badSpread ? 'alert' : undefined}>
            {badSpread ? 'The sell rate must be lower than the buy rate. The gap between them is your profit on each trade.' : 'Use your real market rate. The buy rate is higher than the sell rate: the gap is your profit. Update these whenever the market moves.'}
          </p>
        </>
      ) : (
        <>
          <div className="grid">
            <label className="field"><span>Bybit price symbol</span><input className="input" name="ref_symbol" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} placeholder="BTCUSDT" /></label>
            <label className="field"><span>Or fix the USD price yourself (optional)</span><input className="input" type="number" step="any" min={0} name="manual_usd_price" defaultValue={editing?.manual_usd_price ?? ''} /></label>
            <label className="field"><span>Added to the price when customers buy (%)</span><input className="input" type="number" step="0.01" name="buy_margin_percent" defaultValue={editing?.buy_margin_percent ?? 0} /></label>
            <label className="field"><span>Taken off the price when customers sell (%)</span><input className="input" type="number" step="0.01" name="sell_margin_percent" defaultValue={editing?.sell_margin_percent ?? 0} /></label>
          </div>
          <p className="muted">The naira price is the live dollar price times your USDT rate, then your margin. Leave the USD price empty to follow the live Bybit price.</p>
        </>
      )}

      <div className="grid">
        <label className="field"><span>Smallest trade (₦)</span><input className="input" type="number" name="min_order_ngn" defaultValue={editing?.min_order_ngn ?? ''} placeholder="1000" /></label>
        <label className="field"><span>Largest trade (₦)</span><input className="input" type="number" name="max_order_ngn" defaultValue={editing?.max_order_ngn ?? ''} placeholder="5000000" /></label>
      </div>

      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        {([['is_enabled', 'Shown to customers'], ['buy_enabled', 'Buying'], ['sell_enabled', 'Selling'], ['deposit_enabled', 'Deposits'], ['withdraw_enabled', 'Withdrawals']] as const).map(([k, label]) => (
          <label key={k} className="check"><input type="checkbox" name={k} defaultChecked={editing ? Boolean(editing[k]) : true} /> {label}</label>
        ))}
      </div>
      <button className="btn" disabled={badSpread}>{editing ? 'Save changes' : 'Add coin'}</button>
    </form>
  );
}
