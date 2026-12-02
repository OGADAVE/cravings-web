import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { unitPrices, type AssetRow } from '@/lib/crypto/pricing';
import { NETWORK_PRESETS } from '@/lib/crypto/presets';
import { AssetForm } from '@/components/asset-form';
import { formatNGN } from '@/lib/format';
import { Notice } from '../notice';
import { addAddress, addFee, addNetworkPreset, removeAddress, removeAsset, removeFee, removeNetwork, saveAsset, saveCryptoService, saveNetwork, setAddressActive, toggleNetwork } from './actions';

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

  const priced: Record<string, string | null> = Object.fromEntries(await Promise.all((assets ?? []).map(async (a) => {
    try { const p = await unitPrices(a as AssetRow); return [a.symbol, `buy ${formatNGN(p.buy)} · sell ${formatNGN(p.sell)}`] as const; }
    catch { return [a.symbol, null] as const; }
  })));
  const editing = (assets ?? []).find((a) => a.symbol === sp.edit) ?? null;
  const usdt = (assets ?? []).find((a) => a.symbol === 'USDT');
  const liveNets = (nets ?? []).filter((n) => n.is_enabled);
  const noAddress = liveNets.filter((n) => !(addrs ?? []).some((a) => a.network_id === n.id && a.is_active));
  const have = new Set((assets ?? []).map((a) => a.symbol));
  const haveNet = new Set((nets ?? []).map((n) => `${n.asset_symbol}:${n.code}`));
  const presetsLeft = NETWORK_PRESETS.filter((p) => have.has(p.asset) && !haveNet.has(p.id));

  const steps: { n: number; title: string; done: boolean; optional?: boolean; hint: string }[] = [
    { n: 1, title: 'Add USDT and your rates', done: Boolean(usdt?.is_enabled && priced.USDT), hint: 'Every other price is built from your USDT rates.' },
    { n: 2, title: 'Add other coins', done: (assets ?? []).some((a) => a.symbol !== 'USDT' && a.is_enabled && priced[a.symbol]), optional: true, hint: 'Bitcoin, Ethereum and so on, priced from the live market.' },
    { n: 3, title: 'Add networks', done: liveNets.length > 0, hint: 'Needed for customers to deposit or withdraw. Trading inside the wallet works without them.' },
    { n: 4, title: 'Add a deposit address for each network', done: liveNets.length > 0 && noAddress.length === 0, hint: 'The wallet customers send crypto to. Use one you control.' },
    { n: 5, title: 'Set fees', done: (fees ?? []).length > 0, optional: true, hint: 'Until you add one, trades and withdrawals are free.' },
    { n: 6, title: 'Open crypto to customers', done: Boolean(svc?.is_enabled), hint: 'The last switch.' },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <>
      <h1>Crypto</h1>
      <p className="lede">Customers trade inside their wallets at prices you control. Deposits and withdrawals of real crypto are processed by you.</p>
      <Notice notice={sp.notice} error={sp.error} />
      <p><Link href="/admin/crypto/transfers">Deposits and withdrawals to process{pending ? ` (${pending} waiting)` : ''}</Link></p>

      <section className="card" style={{ marginTop: '1rem' }}>
        <h2>Setup checklist <span className="muted" style={{ fontWeight: 400 }}>({doneCount} of {steps.length})</span></h2>
        <ol className="check-steps">
          {steps.map((s) => (
            <li key={s.n}>
              <span className={`pill ${s.done ? 'pill-ok' : s.optional ? '' : 'pill-pending'}`}>{s.done ? 'Done' : s.optional ? 'Optional' : 'To do'}</span>
              <div><a href={`#step-${s.n <= 2 ? 1 : s.n}`} className="rows-title" style={{ textTransform: 'none' }}>{s.n}. {s.title}</a><p className="muted">{s.hint}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <h2 id="step-1">Coins and prices</h2>
      {(assets ?? []).length === 0 ? <p className="empty">No coins yet. Start with USDT below.</p> : (
        <ul className="rows">
          {assets!.map((a) => (
            <li key={a.symbol} className="plan-row">
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>{a.name} ({a.symbol})</p>
                <p className="muted">{priced[a.symbol] ?? 'No valid price yet: check the rates'} · trades {formatNGN(a.min_order_ngn ?? 0)} to {a.max_order_ngn ? formatNGN(a.max_order_ngn) : 'no limit'}</p>
              </div>
              <div className="actions">
                <span className={`pill ${a.is_enabled && priced[a.symbol] ? 'pill-ok' : ''}`}>{a.is_enabled ? 'Listed' : 'Hidden'}</span>
                {canEdit && <Link className="btn-ghost" href={`/admin/crypto?edit=${a.symbol}#step-1`}>Edit</Link>}
                {canEdit && <form action={removeAsset}><input type="hidden" name="symbol" value={a.symbol} /><button className="btn-ghost">Remove</button></form>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canEdit && <AssetForm action={saveAsset} editing={editing as any} hasUsdt={Boolean(usdt)} />}

      <h2 id="step-3">Networks and deposit addresses</h2>
      <p className="muted">A network is the chain a coin travels on (for example USDT on Tron). Customers must send the right coin on the right network, so each one has an address check built in.</p>
      {canEdit && presetsLeft.length > 0 && (
        <form action={addNetworkPreset} className="panel">
          <h3 className="sub" style={{ margin: 0 }}>Add a common network</h3>
          <div className="grid">
            <label className="field"><span>Network</span>
              <select className="input" name="preset">{presetsLeft.map((p) => <option key={p.id} value={p.id}>{p.asset} on {p.name}</option>)}</select>
            </label>
            <label className="field"><span>Smallest amount accepted (optional)</span><input className="input" type="number" step="any" min={0} name="min_amount" placeholder="A sensible default is used" /></label>
          </div>
          <label className="check"><input type="checkbox" name="is_enabled" defaultChecked /> Switch on now</label>
          <button className="btn">Add network</button>
        </form>
      )}
      {(nets ?? []).length === 0 ? <p className="empty">No networks yet.</p> : (
        <ul className="rows">
          {nets!.map((n) => {
            const mine = (addrs ?? []).filter((a) => a.network_id === n.id);
            return (
              <li key={n.id} className="plan-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: '14rem' }}>
                  <p className="rows-title" style={{ textTransform: 'none' }}>{n.asset_symbol} · {n.name}</p>
                  <p className="muted">Smallest {n.min_amount} · check after {n.confirmations} confirmation(s){n.requires_memo ? ' · memo required' : ''}</p>
                  {n.is_enabled && !mine.some((a) => a.is_active) && <p className="form-error">No active deposit address yet: customers cannot deposit on this network.</p>}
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
                      <input className="input" name="address" placeholder="Paste the deposit address" required />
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
      <p className="muted">Only use an address from a wallet you control, and check every character: customers will send real money to it. Prefer a fresh address you do not use for anything else.</p>
      {canEdit && (assets ?? []).length > 0 && (
        <details className="panel">
          <summary>Add a different network</summary>
          <form action={saveNetwork} className="form">
            <div className="grid">
              <label className="field"><span>Coin</span><select className="input" name="asset_symbol">{assets!.map((a) => <option key={a.symbol}>{a.symbol}</option>)}</select></label>
              <label className="field"><span>Code</span><input className="input" name="code" placeholder="TRC20" required /></label>
              <label className="field"><span>Name shown</span><input className="input" name="name" placeholder="Tron (TRC20)" required /></label>
              <label className="field"><span>Confirmations</span><input className="input" type="number" name="confirmations" defaultValue={1} min={0} /></label>
              <label className="field"><span>Smallest amount</span><input className="input" type="number" step="any" name="min_amount" defaultValue={0} /></label>
              <label className="field"><span>Address pattern (optional)</span><input className="input" name="address_regex" placeholder="^T[A-Za-z0-9]{33}$" /></label>
            </div>
            <label className="check"><input type="checkbox" name="requires_memo" /> Needs a memo / tag</label>
            <label className="check"><input type="checkbox" name="is_enabled" /> Switch on now</label>
            <button className="btn">Add network</button>
          </form>
        </details>
      )}

      <h2 id="step-5">Fees</h2>
      <p className="muted">Buy and sell fees are in naira (a percentage of the trade or a fixed amount). Withdrawal fees are in the coin itself. A fee for one network overrides an all-networks fee.</p>
      {(fees ?? []).length === 0 ? <p className="empty">No fees yet. Trades and withdrawals are free until you add one.</p> : (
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
        <details className="panel">
          <summary>Add a fee</summary>
          <form action={addFee} className="form">
            <div className="grid">
              <label className="field"><span>Coin</span><select className="input" name="asset_symbol">{assets!.map((a) => <option key={a.symbol}>{a.symbol}</option>)}</select></label>
              <label className="field"><span>Applies to</span><select className="input" name="side"><option value="buy">Customers buying</option><option value="sell">Customers selling</option><option value="withdrawal">Withdrawals</option></select></label>
              <label className="field"><span>Only this network (optional)</span><select className="input" name="network_id"><option value="">All networks</option>{(nets ?? []).map((n) => <option key={n.id} value={n.id}>{n.asset_symbol} {n.code}</option>)}</select></label>
              <label className="field"><span>Type</span><select className="input" name="fee_type"><option value="percent">Percent</option><option value="flat">Fixed amount</option></select></label>
              <label className="field"><span>Value</span><input className="input" type="number" step="any" min={0} name="fee_value" required /></label>
              <label className="field"><span>Minimum fee</span><input className="input" type="number" step="any" min={0} name="min_fee" /></label>
              <label className="field"><span>Maximum fee</span><input className="input" type="number" step="any" min={0} name="max_fee" /></label>
            </div>
            <button className="btn">Add fee</button>
          </form>
        </details>
      )}

      <h2 id="step-6">Open to customers</h2>
      <form action={saveCryptoService} className="panel">
        <label className="check"><input type="checkbox" name="enabled" defaultChecked={Boolean(svc?.is_enabled)} disabled={!canEdit} /> Crypto is open to customers</label>
        <div className="grid">
          <label className="field"><span>Verification needed to use crypto</span>
            <select className="input" name="minTier" defaultValue={svc?.min_kyc_tier ?? 0} disabled={!canEdit}>
              <option value={0}>None</option><option value={1}>Tier 1 (ID and selfie)</option><option value={2}>Tier 2 (also proof of address)</option>
            </select>
          </label>
        </div>
        <p className="muted">It cannot be opened until a listed coin has a valid price. Many businesses require at least Tier 1 for crypto.</p>
        {canEdit && <button className="btn">Save</button>}
      </form>
    </>
  );
}
