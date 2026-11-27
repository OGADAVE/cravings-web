import { getAdminRole, logAdminAction } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseRange, toCsv } from '@/lib/report-range';

export async function GET(request: Request) {
  const who = await getAdminRole();
  if (!who || (who.role !== 'super_admin' && who.role !== 'finance')) return new Response('Forbidden', { status: 403 });

  const url = new URL(request.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  const report = sp.report;
  const { from, to } = parseRange(sp);
  const d = createAdminClient();
  let csv = '';

  if (report === 'daily') {
    const { data } = await d.rpc('admin_report_daily', { p_from: from.toISOString(), p_to: to.toISOString() });
    csv = toCsv(['day', 'category', 'status', 'transactions', 'amount_ngn'], ((data ?? []) as any[]).map((r) => [r.day, r.category, r.status, Number(r.txn_count), Number(r.total_amount)]));
  } else if (report === 'services') {
    const { data } = await d.rpc('admin_report_services', { p_from: from.toISOString(), p_to: to.toISOString() });
    csv = toCsv(['service', 'provider', 'orders', 'succeeded', 'failed', 'held', 'revenue_ngn', 'margin_ngn'], ((data ?? []) as any[]).map((r) => [r.service, r.provider, Number(r.orders), Number(r.succeeded), Number(r.failed), Number(r.held), Number(r.total), Number(r.margin)]));
  } else if (report === 'deposits') {
    const { data } = await d.rpc('admin_report_deposits', { p_from: from.toISOString(), p_to: to.toISOString() });
    csv = toCsv(['day', 'status', 'deposits', 'amount_ngn', 'gateway_fees_ngn'], ((data ?? []) as any[]).map((r) => [r.day, r.status, Number(r.deposits), Number(r.total), Number(r.gateway_fees)]));
  } else if (report === 'transactions') {
    let q = d.from('transactions').select('created_at, reference, user_id, type, service_category, status, amount, currency, fee, provider, failure_reason');
    if (sp.category) q = q.eq('service_category', sp.category);
    if (sp.status) q = q.eq('status', sp.status);
    if (sp.from) q = q.gte('created_at', from.toISOString());
    if (sp.to) q = q.lt('created_at', to.toISOString());
    if (sp.q) q = q.ilike('reference', `%${sp.q.replace(/[%,()]/g, '')}%`);
    const { data } = await q.order('created_at', { ascending: false }).limit(20_000);
    csv = toCsv(['created_at', 'reference', 'user_id', 'type', 'service', 'status', 'amount', 'currency', 'fee', 'provider', 'failure_reason'],
      (data ?? []).map((r) => [r.created_at, r.reference, r.user_id, r.type, r.service_category, r.status, Number(r.amount), r.currency, Number(r.fee), r.provider, r.failure_reason]));
  } else {
    return new Response('Unknown report', { status: 400 });
  }

  await logAdminAction({ adminId: who.userId, action: 'report.export', targetTable: 'reports', targetId: report, after: { from: from.toISOString(), to: to.toISOString(), filters: sp } });
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="cravings-${report}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
