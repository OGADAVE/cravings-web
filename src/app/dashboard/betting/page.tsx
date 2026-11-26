import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { BettingForm } from '@/components/bill-forms';
import { BETTING_OPERATORS } from '@/lib/purchases/static-catalog';

export const metadata = { title: 'Fund betting account' };

export default async function BettingPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();
  const [{ data: svc }, { data: prods }, { data: wallet }] = await Promise.all([
    admin.from('services').select('is_enabled, min_amount, max_amount, margin_type, margin_value').eq('code', 'betting').maybeSingle(),
    admin.from('provider_products').select('network').eq('service_code', 'betting').eq('is_available', true),
    supabase.from('wallets').select('balance, locked_balance').eq('user_id', user.id).eq('currency', 'NGN').maybeSingle(),
  ]);
  const operators = BETTING_OPERATORS.filter((o) => prods?.some((p) => p.network === o.code)).map((o) => ({ code: o.code, name: o.name }));
  const balance = Number(wallet?.balance ?? 0) - Number(wallet?.locked_balance ?? 0);
  return (
    <>
      <h1>Fund betting account</h1>
      <p className="muted">For adults only (18+). Please bet responsibly.</p>
      {!svc?.is_enabled || operators.length === 0 ? (
        <p className="empty">Betting funding is not available right now. Please check back soon.</p>
      ) : (
        <BettingForm operators={operators} min={Number(svc.min_amount ?? 100)} max={Number(svc.max_amount ?? 100000)}
          feeCfg={{ type: svc.margin_type, value: Number(svc.margin_value ?? 0) }} balance={balance} />
      )}
    </>
  );
}
