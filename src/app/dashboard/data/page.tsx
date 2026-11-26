import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { DataForm, type PlanOption } from '@/components/purchase-forms';
import { NETWORKS } from '@/lib/purchases/types';

export const metadata = { title: 'Buy data' };

export default async function DataPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();

  const [{ data: svc }, { data: plans }, { data: wallet }] = await Promise.all([
    admin.from('services').select('is_enabled').eq('code', 'data').maybeSingle(),
    admin.from('data_plans').select('id, network, name, selling_price').eq('is_active', true).order('network').order('size_mb').order('validity_days'),
    supabase.from('wallets').select('balance, locked_balance').eq('user_id', user.id).eq('currency', 'NGN').maybeSingle(),
  ]);

  // Only offer plans that at least one provider can currently deliver.
  const ids = (plans ?? []).map((p) => p.id);
  const { data: prods } = ids.length
    ? await admin.from('provider_products').select('data_plan_id').eq('service_code', 'data').eq('is_available', true).in('data_plan_id', ids)
    : { data: [] as { data_plan_id: string }[] };
  const deliverable = new Set((prods ?? []).map((p) => p.data_plan_id));
  const options: PlanOption[] = (plans ?? []).filter((p) => deliverable.has(p.id))
    .map((p) => ({ id: p.id, network: p.network, name: p.name, price: Number(p.selling_price) }));
  const networks = NETWORKS.filter((n) => options.some((o) => o.network === n));
  const balance = Number(wallet?.balance ?? 0) - Number(wallet?.locked_balance ?? 0);

  return (
    <>
      <h1>Buy data</h1>
      {!svc?.is_enabled || options.length === 0 ? (
        <p className="empty">Data is not available right now. Please check back soon.</p>
      ) : (
        <DataForm networks={networks} plans={options} balance={balance} />
      )}
    </>
  );
}
