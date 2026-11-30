import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SenderRequestForm, SmsForm } from '@/components/bill-forms';
import { MAX_SMS_RECIPIENTS } from '@/lib/purchases/sms-text';
import { formatDate } from '@/lib/format';
import { smsDefaults } from '@/lib/sms/senders';

export const metadata = { title: 'Bulk SMS' };

export default async function SmsPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  const supabase = await createClient();
  const [{ data: svc }, { data: mine }, { data: wallet }, { data: recent }] = await Promise.all([
    admin.from('services').select('is_enabled, unit_price').eq('code', 'bulk_sms').maybeSingle(),
    supabase.from('sms_sender_ids').select('sender_id, status, approved_providers, created_at').order('created_at', { ascending: false }),
    supabase.from('wallets').select('balance, locked_balance').eq('user_id', user.id).eq('currency', 'NGN').maybeSingle(),
    supabase.from('vtu_orders').select('id, status, recipient, amount, created_at').eq('service_type', 'bulk_sms').order('created_at', { ascending: false }).limit(5),
  ]);
  const def = await smsDefaults();
  const senders = [...(def.sender && def.providers.length ? [def.sender] : []), ...(mine ?? []).filter((s) => s.status === 'approved' && Array.isArray(s.approved_providers) && s.approved_providers.length > 0).map((s) => s.sender_id)];
  const balance = Number(wallet?.balance ?? 0) - Number(wallet?.locked_balance ?? 0);
  const ready = svc?.is_enabled && Number(svc.unit_price ?? 0) > 0;

  return (
    <>
      <h1>Bulk SMS</h1>
      {!ready ? (
        <p className="empty">Bulk SMS is not available right now. Please check back soon.</p>
      ) : senders.length === 0 ? (
        <p className="muted">You need an approved sender name before you can send. Request one below.</p>
      ) : (
        <SmsForm senders={senders} unitPrice={Number(svc!.unit_price)} balance={balance} maxRecipients={MAX_SMS_RECIPIENTS} />
      )}

      {ready && (
        <>
          <h2>Your sender names</h2>
          {(mine ?? []).length === 0 ? <p className="empty">No requests yet.</p> : (
            <ul className="rows">
              {mine!.map((s) => (
                <li key={s.sender_id}>
                  <div><p className="rows-title" style={{ textTransform: 'none' }}>{s.sender_id}</p><p className="muted">Requested {formatDate(s.created_at)}</p></div>
                  <span className={`pill ${s.status === 'approved' ? 'pill-ok' : s.status === 'rejected' ? 'pill-failed' : 'pill-pending'}`}>{s.status === 'approved' ? 'Approved' : s.status === 'rejected' ? 'Rejected' : 'Waiting for approval'}</span>
                </li>
              ))}
            </ul>
          )}
          <h2>Request a sender name</h2>
          <SenderRequestForm />

          {(recent ?? []).length > 0 && (
            <>
              <h2>Recent messages</h2>
              <ul className="rows">
                {recent!.map((o) => (
                  <li key={o.id}>
                    <div><p className="rows-title">{o.recipient}</p><p className="muted">{formatDate(o.created_at)}</p></div>
                    <span className={`pill pill-${o.status === 'success' ? 'success' : o.status === 'failed' ? 'failed' : 'pending'}`}>{o.status === 'success' ? 'Sent' : o.status === 'failed' ? 'Refunded' : 'Processing'}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </>
  );
}
