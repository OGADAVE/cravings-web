import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { AirtimeForm } from '@/components/purchase-forms';
import { NETWORKS } from '@/lib/purchases/types';

export const metadata = { title: 'Buy airtime' };

export default async function AirtimePage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();

  const [{ data: svc }, { data: prods }, { data: wallet }] = await Promise.all([
    admin.from('services').select('is_enabled, min_amount, max_amount').eq('code', 'airtime').maybeSingle(),
    admin.from('provider_products').select('network').eq('service_code', 'airtime').eq('is_available', true),
    supabase.from('wallets').select('balance, locked_balance').eq('user_id', user.id).eq('currency', 'NGN').maybeSingle(),
  ]);
  const networks = NETWORKS.filter((n) => prods?.some((p) => p.network === n));
  const balance = Number(wallet?.balance ?? 0) - Number(wallet?.locked_balance ?? 0);

  return (
    <>
      <h1>Buy airtime</h1>
      {!svc?.is_enabled || networks.length === 0 ? (
        <p className="empty">Airtime is not available right now. Please check back soon.</p>
      ) : (
        <AirtimeForm networks={networks} min={Number(svc.min_amount ?? 50)} max={Number(svc.max_amount ?? 50000)} balance={balance} />
      )}
    </>
  );
}
