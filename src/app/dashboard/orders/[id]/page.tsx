import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { formatDate, formatNGN } from '@/lib/format';
import { discoName, operatorName } from '@/lib/purchases/static-catalog';

export const metadata = { title: 'Receipt' };

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const supabase = await createClient();
  const { data: o } = await supabase.from('vtu_orders').select('id, service_type, status, recipient, amount, network, details, created_at').eq('id', id).maybeSingle();
  if (!o) notFound();

  const det = (o.details ?? {}) as Record<string, any>;
  const status = o.status === 'success' ? 'Completed' : o.status === 'failed' ? 'Refunded' : 'Processing';
  const rows: [string, string][] = [['Status', status], ['Date', formatDate(o.created_at)], ['Total', formatNGN(o.amount)]];
  if (o.service_type === 'electricity') {
    rows.unshift(['Meter', `${o.recipient} (${det.meter_type ?? ''})`], ['Company', discoName(String(o.network))]);
    if (det.customer_name) rows.push(['Account name', String(det.customer_name)]);
    if (det.fee) rows.push(['Service fee', formatNGN(det.fee)]);
  } else if (o.service_type === 'betting') {
    rows.unshift(['Platform', operatorName(String(o.network))], ['Account', String(o.recipient)]);
    if (det.customer_name) rows.push(['Account name', String(det.customer_name)]);
  } else if (o.service_type === 'bulk_sms') {
    rows.unshift(['Sent to', String(o.recipient)], ['Sender name', String(det.sender_id ?? '')]);
  } else {
    rows.unshift(['To', String(o.recipient)], ['Network', String(o.network).toUpperCase()]);
    if (det.plan) rows.push(['Plan', String(det.plan)]);
  }

  return (
    <>
      <h1 style={{ textTransform: 'capitalize' }}>{String(o.service_type).replace('_', ' ')} receipt</h1>
      {o.service_type === 'electricity' && o.status === 'success' && det.token && (
        <div className="token">
          <p className="muted">Your electricity token{det.units ? ` (${det.units} units)` : ''}</p>
          <p className="token-code">{String(det.token)}</p>
        </div>
      )}
      <dl className="receipt">
        {rows.map(([k, v]) => (<div key={k}><dt>{k}</dt><dd>{v}</dd></div>))}
      </dl>
      <p><Link href="/dashboard/transactions">Back to history</Link></p>
    </>
  );
}
