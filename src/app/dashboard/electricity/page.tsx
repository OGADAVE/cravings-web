import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ElectricityForm } from '@/components/bill-forms';
import { DISCOS } from '@/lib/purchases/static-catalog';

export const metadata = { title: 'Pay electricity' };

export default async function ElectricityPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();
  const [{ data: svc }, { data: prods }, { data: wallet }] = await Promise.all([
    admin.from('services').select('is_enabled, min_amount, max_amount, margin_type, margin_value').eq('code', 'electricity').maybeSingle(),
    admin.from('provider_products').select('network').eq('service_code', 'electricity').eq('is_available', true),
    supabase.from('wallets').select('balance, locked_balance').eq('user_id', user.id).eq('currency', 'NGN').maybeSingle(),
  ]);
  const discos = DISCOS.filter((d) => prods?.some((p) => p.network === d.code)).map((d) => ({ code: d.code, name: d.name }));
  const balance = Number(wallet?.balance ?? 0) - Number(wallet?.locked_balance ?? 0);
  return (
    <>
      <h1>Pay electricity</h1>
      {!svc?.is_enabled || discos.length === 0 ? (
        <p className="empty">Electricity payments are not available right now. Please check back soon.</p>
      ) : (
        <ElectricityForm discos={discos} min={Number(svc.min_amount ?? 500)} max={Number(svc.max_amount ?? 200000)}
          feeCfg={{ type: svc.margin_type, value: Number(svc.margin_value ?? 0) }} balance={balance} />
      )}
    </>
  );
}
