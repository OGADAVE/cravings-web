import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatNGN } from '@/lib/format';
import { NETWORKS } from '@/lib/purchases/types';
import { Notice } from '../notice';
import { saveAirtimeDiscount, savePlan, saveSmsCost } from './actions';
import { listAdapters } from '@/lib/purchases/adapters';
import { discoName, operatorName } from '@/lib/purchases/static-catalog';

export const metadata = { title: 'Pricing' };


export default async function PricingPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string; network?: string; show?: string; svc?: string }> }) {
  const { role } = await requireAdmin();
  const sp = await searchParams;
  const canEdit = role === 'super_admin' || role === 'finance';
  const network = (NETWORKS as string[]).includes(sp.network ?? '') ? sp.network! : 'mtn';
  const show = sp.show === 'active' ? 'active' : sp.show === 'all' ? 'all' : 'review';
  const svc = ['airtime', 'electricity', 'betting'].includes(sp.svc ?? '') ? sp.svc! : 'airtime';
  const d = createAdminClient();
  const NAMES: Record<string, string> = Object.fromEntries(listAdapters().map((a) => [a.code, a.label]));

  let plansQ = d.from('data_plans').select('id, name, selling_price, is_active, plan_type').eq('network', network).order('size_mb').order('validity_days').limit(150);
  if (show === 'review') plansQ = plansQ.eq('is_active', false);
  if (show === 'active') plansQ = plansQ.eq('is_active', true);

  const [{ data: airtime }, { data: plans }, { data: smsCost }] = await Promise.all([
    d.from('provider_products').select('id, provider_code, network, variant, discount_percent, is_available').eq('service_code', svc).order('network').order('variant').order('provider_code'),
    plansQ,
    d.from('provider_products').select('provider_code, cost_price').eq('service_code', 'bulk_sms'),
  ]);
  const { data: smsLinks } = await d.from('provider_services').select('provider_code').eq('service_code', 'bulk_sms').order('priority');
  const ids = (plans ?? []).map((p) => p.id);
  const { data: prods } = ids.length
    ? await d.from('provider_products').select('data_plan_id, provider_code, cost_price').eq('service_code', 'data').eq('is_available', true).in('data_plan_id', ids)
    : { data: [] as { data_plan_id: string; provider_code: string; cost_price: number }[] };

  const tab = (label: string, v: string) => (
    <Link href={`/admin/pricing?network=${network}&show=${v}`} aria-current={show === v ? 'page' : undefined} className="tab">{label}</Link>
  );

  return (
    <>
      <h1>Pricing</h1>
      <Notice notice={sp.notice} error={sp.error} />

      <section className="panel">
        <h2>Provider discounts</h2>
        <p className="muted">
          For airtime, electricity and betting the customer pays face value (plus any fee set under Routing); your profit is the
          provider&apos;s discount. Inlomax reports its own on sync; enter the others from your provider dashboards.
          This is also what &quot;cheapest first&quot; routing compares.
        </p>
        <div className="tabs" role="navigation" aria-label="Service">
          {['airtime', 'electricity', 'betting'].map((x) => (
            <Link key={x} href={`/admin/pricing?svc=${x}`} aria-current={svc === x ? 'page' : undefined} className="tab" style={{ textTransform: 'capitalize' }}>{x}</Link>
          ))}
        </div>
        {(airtime ?? []).length === 0 ? <p className="empty">No {svc} products yet. Sync a provider catalogue under Routing.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Provider</th><th>{svc === 'airtime' ? 'Network' : svc === 'electricity' ? 'DisCo' : 'Platform'}</th><th>Discount (%)</th><th /></tr></thead>
              <tbody>
                {airtime!.map((a) => (
                  <tr key={a.id}>
                    <td>{NAMES[a.provider_code] ?? a.provider_code}{a.is_available ? '' : ' (not listed)'}</td>
                    <td>{svc === 'electricity' ? `${discoName(a.network)} ${a.variant}` : svc === 'betting' ? operatorName(a.network) : a.network.toUpperCase()}</td>
                    <td colSpan={2}>
                      <form action={saveAirtimeDiscount} className="inline-form">
                        <input type="hidden" name="id" value={a.id} />
                        <input className="input input-sm" type="number" step="0.01" min={0} max={99.9} name="discount" defaultValue={a.discount_percent} disabled={!canEdit} />
                        {canEdit && <button className="btn-ghost">Save</button>}
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Bulk SMS: what each provider charges you</h2>
        <p className="muted">Per SMS part, per number. The price customers pay is set under Routing. Routing never sells below this cost.</p>
        {(smsLinks ?? []).length === 0 ? <p className="empty">No SMS provider is attached yet. Attach one under Routing.</p> : (
          <ul className="rows flush">
            {smsLinks!.map((l) => (
              <li key={l.provider_code}>
                <p className="rows-title" style={{ textTransform: 'none' }}>{NAMES[l.provider_code] ?? l.provider_code}</p>
                <form action={saveSmsCost} className="inline-form">
                  <input type="hidden" name="provider" value={l.provider_code} />
                  <input className="input input-sm" type="number" step="0.01" min={0} name="cost" defaultValue={smsCost?.find((c) => c.provider_code === l.provider_code)?.cost_price ?? ''} disabled={!canEdit} aria-label={`${NAMES[l.provider_code] ?? l.provider_code} cost per SMS part`} />
                  {canEdit && <button className="btn-ghost">Save</button>}
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <h2>Data plans</h2>
      <p className="muted">New plans arrive switched off at your provider&apos;s cost plus the margin set under Routing. Check the price, then switch on.</p>
      <div className="tabs" role="navigation" aria-label="Network">
        {NETWORKS.map((n) => (
          <Link key={n} href={`/admin/pricing?network=${n}&show=${show}`} aria-current={network === n ? 'page' : undefined} className="tab">{n.toUpperCase()}</Link>
        ))}
      </div>
      <div className="tabs" role="navigation" aria-label="Filter">
        {tab('Needs review', 'review')}{tab('Live', 'active')}{tab('All', 'all')}
      </div>

      {(plans ?? []).length === 0 ? <p className="empty">Nothing to show here.</p> : (
        <ul className="rows">
          {plans!.map((p) => {
            const mine = (prods ?? []).filter((x) => x.data_plan_id === p.id);
            const cheapest = mine.length ? Math.min(...mine.map((x) => Number(x.cost_price))) : null;
            const margin = cheapest === null ? null : Number(p.selling_price) - cheapest;
            return (
              <li key={p.id} className="plan-row">
                <div>
                  <p className="rows-title">{p.name}</p>
                  <p className="muted">
                    {mine.length ? mine.map((x) => `${NAMES[x.provider_code] ?? x.provider_code} ${formatNGN(x.cost_price)}`).join(' · ') : 'No provider offers this right now'}
                    {margin !== null && ` · margin at cheapest ${formatNGN(margin)}`}
                  </p>
                </div>
                <form action={savePlan} className="inline-form">
                  <input type="hidden" name="id" value={p.id} />
                  <input type="hidden" name="network" value={network} />
                  <input type="hidden" name="show" value={show} />
                  <input className="input input-sm" type="number" step="1" min={0} name="price" defaultValue={Number(p.selling_price)} disabled={!canEdit} aria-label={`Selling price for ${p.name}`} />
                  {canEdit && (
                    <>
                      <button className="btn-ghost" name="intent" value="save">Save price</button>
                      <button className={p.is_active ? 'btn-ghost' : 'btn btn-sm'} name="intent" value="toggle">{p.is_active ? 'Switch off' : 'Switch on'}</button>
                    </>
                  )}
                </form>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
