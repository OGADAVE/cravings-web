import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { unitPrices, type AssetRow } from '@/lib/crypto/pricing';
import { formatNGN } from '@/lib/format';
import { Notice } from '../notice';
import { addAddress, addFee, removeAddress, removeAsset, removeFee, removeNetwork, saveAsset, saveNetwork, setAddressActive, toggleNetwork } from './actions';

export const metadata = { title: 'Crypto' };

export default async function AdminCryptoPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string; edit?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const canEdit = role === 'super_admin';
  const d = createAdminClient();
  const [{ data: assets }, { data: nets }, { data: addrs }, { data: fees }, { data: svc }, { count: pending }] = await Promise.all([
    d.from('crypto_assets').select('*').order('sort_order').order('symbol'),
    d.from('crypto_networks').select('*').order('asset_symbol').order('code'),
    d.from('crypto_deposit_addresses').select('*').order('created_at'),
    d.from('crypto_fees').select('*').order('asset_symbol').order('side'),
    d.from('services').select('is_enabled, min_kyc_tier').eq('code', 'crypto').maybeSingle(),
    d.from('crypto_transfers').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);

  const prices = Object.fromEntries(await Promise.all((assets ?? []).map(async (a) => {
    try { const p = await unitPrices(a as AssetRow); return [a.symbol, `buy ${formatNGN(p.buy)} · sell ${formatNGN(p.sell)}`] as const; }
    catch { return [a.symbol, 'no valid price'] as const; }
  })));
  const editing = (assets ?? []).find((a) => a.symbol === sp.edit);

  return (
    <>
      <h1>Crypto</h1>
      <p className="lede">Trades are instant swaps inside customers&apos; wallets. Deposits and withdrawals of real crypto are processed by you.</p>
      <Notice notice={sp.notice} error={sp.error} />
      <p><Link href="/admin/crypto/transfers">Deposits and withdrawals to process{pending ? ` (${pending} waiting)` : ''}</Link></p>
      <p className="muted">
        Service is {svc?.is_enabled ? 'open to customers' : 'switched off'} (switch it on under Routing). Required identity level: {svc?.min_kyc_tier ?? 0}.
        Prices: USDT uses your manual rates; other coins use the live Bybit price (or your manual USD price) times your USDT rate and margin.
      </p>

      <h2>Assets</h2>
      {(assets ?? []).length === 0 ? <p className="empty">No assets yet. Add USDT first: every other price is built from it.</p> : (
        <ul className="rows">
          {assets!.map((a) => (
            <li key={a.symbol} className="plan-row">
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>{a.name} ({a.symbol})</p>
                <p className="muted">{prices[a.symbol]} · trades {formatNGN(a.min_order_ngn ?? 0)} to {a.max_order_ngn ? formatNGN(a.max_order_ngn) : 'no limit'}</p>
              </div>
              <div className="actions">
                <span className={`pill ${a.is_enabled ? 'pill-ok' : ''}`}>{a.is_enabled ? 'On' : 'Off'}</span>
                {canEdit && <Link className="btn-ghost" href={`/admin/crypto?edit=${a.symbol}`}>Edit</Link>}
                {canEdit && <form action={removeAsset}><input type="hidden" name="symbol" value={a.symbol} /><button className="btn-ghost">Remove</button></form>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <form action={saveAsset} className="panel" key={editing?.symbol ?? 'new'}>
          <h2>{editing ? `Edit ${editing.symbol}` : 'Add an asset'}</h2>
          <div className="grid">
            <label className="field"><span>Symbol</span><input className="input" name="symbol" defaultValue={editing?.symbol} readOnly={Boolean(editing)} placeholder="USDT" required /></label>
            <label className="field"><span>Name</span><input className="input" name="name" defaultValue={editing?.name} placeholder="Tether" required /></label>
            <label className="field"><span>Decimals</span><input className="input" type="number" name="decimals" defaultValue={editing?.decimals ?? 8} min={0} max={18} /></label>
            <label className="field"><span>Pricing</span>
              <select className="input" name="pricing_mode" defaultValue={editing?.pricing_mode ?? 'market'}>
                <option value="manual">Manual NGN rates (use for USDT)</option><option value="market">Market price x USDT rate</option>
              </select>
            </label>
            <label className="field"><span>Manual buy rate (₦ per unit)</span><input className="input" type="number" step="any" name="buy_rate_ngn" defaultValue={editing?.buy_rate_ngn ?? ''} /></label>
            <label className="field"><span>Manual sell rate (₦ per unit)</span><input className="input" type="number" step="any" name="sell_rate_ngn" defaultValue={editing?.sell_rate_ngn ?? ''} /></label>
            <label className="field"><span>Bybit price symbol</span><input className="input" name="ref_symbol" defaultValue={editing?.ref_symbol ?? ''} placeholder="BTCUSDT" /></label>
            <label className="field"><span>Manual USD price (overrides Bybit)</span><input className="input" type="number" step="any" name="manual_usd_price" defaultValue={editing?.manual_usd_price ?? ''} /></label>
            <label className="field"><span>Buy margin (%)</span><input className="input" type="number" step="0.01" name="buy_margin_percent" defaultValue={editing?.buy_margin_percent ?? 0} /></label>
            <label className="field"><span>Sell margin (%)</span><input className="input" type="number" step="0.01" name="sell_margin_percent" defaultValue={editing?.sell_margin_percent ?? 0} /></label>
            <label className="field"><span>Smallest trade (₦)</span><input className="input" type="number" name="min_order_ngn" defaultValue={editing?.min_order_ngn ?? ''} /></label>
            <label className="field"><span>Largest trade (₦)</span><input className="input" type="number" name="max_order_ngn" defaultValue={editing?.max_order_ngn ?? ''} /></label>
          </div>
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {([['is_enabled', 'Listed'], ['buy_enabled', 'Buying'], ['sell_enabled', 'Selling'], ['deposit_enabled', 'Deposits'], ['withdraw_enabled', 'Withdrawals']] as const).map(([k, label]) => (
              <label key={k} className="check"><input type="checkbox" name={k} defaultChecked={editing ? Boolean((editing as any)[k]) : k !== 'is_enabled'} /> {label}</label>
            ))}
          </div>
          <button className="btn">{editing ? 'Save changes' : 'Add asset'}</button>
        </form>
      )}

      <h2>Networks</h2>
      {(nets ?? []).length === 0 ? <p className="empty">No networks yet.</p> : (
        <ul className="rows">
          {nets!.map((n) => {
            const mine = (addrs ?? []).filter((a) => a.network_id === n.id);
            return (
              <li key={n.id} className="plan-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: '14rem' }}>
                  <p className="rows-title" style={{ textTransform: 'none' }}>{n.asset_symbol} · {n.name} ({n.code})</p>
                  <p className="muted">Minimum {n.min_amount} · {n.confirmations} confirmation(s){n.requires_memo ? ' · memo required' : ''}</p>
                  {mine.map((a) => (
                    <div key={a.id} className="inline-form" style={{ marginTop: '0.4rem' }}>
                      <code>{a.address}</code>{a.memo ? <span className="muted">memo {a.memo}</span> : null}
                      <span className={`pill ${a.is_active ? 'pill-ok' : ''}`}>{a.is_active ? 'Shown to customers' : 'Off'}</span>
                      {canEdit && <>
                        <form action={setAddressActive}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="active" value={String(!a.is_active)} /><button className="btn-ghost">{a.is_active ? 'Turn off' : 'Use this one'}</button></form>
                        <form action={removeAddress}><input type="hidden" name="id" value={a.id} /><button className="btn-ghost">Remove</button></form>
                      </>}
                    </div>
                  ))}
                  {canEdit && (
                    <form action={addAddress} className="inline-form" style={{ marginTop: '0.6rem' }}>
                      <input type="hidden" name="network_id" value={n.id} />
                      <input className="input" name="address" placeholder="Deposit address" required />
                      <input className="input input-sm" name="memo" placeholder="Memo (if any)" />
                      <button className="btn-ghost">Add address</button>
                    </form>
                  )}
                </div>
                <div className="actions">
                  <span className={`pill ${n.is_enabled ? 'pill-ok' : ''}`}>{n.is_enabled ? 'On' : 'Off'}</span>
                  {canEdit && <>
                    <form action={toggleNetwork}><input type="hidden" name="id" value={n.id} /><input type="hidden" name="enable" value={String(!n.is_enabled)} /><button className="btn-ghost">{n.is_enabled ? 'Turn off' : 'Turn on'}</button></form>
                    <form action={removeNetwork}><input type="hidden" name="id" value={n.id} /><button className="btn-ghost">Remove</button></form>
                  </>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && (assets ?? []).length > 0 && (
        <form action={saveNetwork} className="panel">
          <h2>Add a network</h2>
          <div className="grid">
            <label className="field"><span>Asset</span><select className="input" name="asset_symbol">{assets!.map((a) => <option key={a.symbol}>{a.symbol}</option>)}</select></label>
            <label className="field"><span>Code</span><input className="input" name="code" placeholder="TRC20" required /></label>
            <label className="field"><span>Name shown</span><input className="input" name="name" placeholder="Tron (TRC20)" required /></label>
            <label className="field"><span>Confirmations</span><input className="input" type="number" name="confirmations" defaultValue={1} min={0} /></label>
            <label className="field"><span>Smallest amount (in the asset)</span><input className="input" type="number" step="any" name="min_amount" defaultValue={0} /></label>
            <label className="field"><span>Address pattern (optional regex)</span><input className="input" name="address_regex" placeholder="^T[A-Za-z0-9]{33}$" /></label>
          </div>
          <label className="check"><input type="checkbox" name="requires_memo" /> Needs a memo / tag</label>
          <label className="check"><input type="checkbox" name="is_enabled" /> Switch on now</label>
          <button className="btn">Add network</button>
        </form>
      )}

      <h2>Fees</h2>
      <p className="muted">Buy and sell fees are in naira (percent of the trade value or a fixed amount). Withdrawal fees are in the coin itself. A network-specific fee wins over an all-networks one.</p>
      {(fees ?? []).length === 0 ? <p className="empty">No fees set. Trades and withdrawals are free until you add one.</p> : (
        <ul className="rows">
          {fees!.map((f) => (
            <li key={f.id}>
              <p>{f.asset_symbol} · {f.side} · {f.fee_type === 'percent' ? `${f.fee_value}%` : f.fee_value}{f.min_fee !== null ? ` · min ${f.min_fee}` : ''}{f.max_fee !== null ? ` · max ${f.max_fee}` : ''}{f.network_id ? ' · one network' : ''}</p>
              {canEdit && <form action={removeFee}><input type="hidden" name="id" value={f.id} /><button className="btn-ghost">Remove</button></form>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (assets ?? []).length > 0 && (
        <form action={addFee} className="panel">
          <h2>Add a fee</h2>
          <div className="grid">
            <label className="field"><span>Asset</span><select className="input" name="asset_symbol">{assets!.map((a) => <option key={a.symbol}>{a.symbol}</option>)}</select></label>
            <label className="field"><span>Applies to</span><select className="input" name="side"><option value="buy">Buying</option><option value="sell">Selling</option><option value="withdrawal">Withdrawals</option></select></label>
            <label className="field"><span>Network (optional)</span><select className="input" name="network_id"><option value="">All networks</option>{(nets ?? []).map((n) => <option key={n.id} value={n.id}>{n.asset_symbol} {n.code}</option>)}</select></label>
            <label className="field"><span>Type</span><select className="input" name="fee_type"><option value="percent">Percent</option><option value="flat">Fixed amount</option></select></label>
            <label className="field"><span>Value</span><input className="input" type="number" step="any" min={0} name="fee_value" required /></label>
            <label className="field"><span>Minimum fee</span><input className="input" type="number" step="any" min={0} name="min_fee" /></label>
            <label className="field"><span>Maximum fee</span><input className="input" type="number" step="any" min={0} name="max_fee" /></label>
          </div>
          <button className="btn">Add fee</button>
        </form>
      )}
    </>
  );
}
