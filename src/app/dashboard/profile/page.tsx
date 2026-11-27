import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { siteUrl } from '@/lib/env';
import { CopyButton } from '@/components/copy-button';
import { ReferralClaim } from '@/components/referral-claim';
import { formatNGN } from '@/lib/format';

export const metadata = { title: 'Profile' };

export default async function ProfilePage() {
  const user = await requireUser();
  const supabase = await createClient();
  const [{ data: p }, { data: setting }, { data: wallet }, { data: invited }] = await Promise.all([
    supabase.from('profiles').select('full_name, phone, referral_code, kyc_tier, kyc_status').eq('id', user.id).maybeSingle(),
    createAdminClient().from('app_settings').select('value').eq('key', 'referral').maybeSingle(),
    supabase.from('wallets').select('balance').eq('user_id', user.id).eq('currency', 'REFERRAL').maybeSingle(),
    supabase.from('referrals').select('bonus_status').eq('referrer_id', user.id),
  ]);
  const rule = (setting?.value ?? {}) as { enabled?: boolean; bonus_ngn?: number; referee_bonus_ngn?: number; min_deposit_ngn?: number; window_days?: number; min_claim_ngn?: number };
  const link = p?.referral_code ? `${siteUrl()}/register?ref=${p.referral_code}` : '';
  const status = p?.kyc_status === 'approved' ? 'Verified' : p?.kyc_status === 'pending' ? 'In review' : p?.kyc_status === 'rejected' ? 'Not approved' : 'Not verified';
  const earnings = Number(wallet?.balance ?? 0);
  const rewarded = (invited ?? []).filter((r) => r.bonus_status === 'paid').length;

  return (
    <>
      <h1>Profile</h1>
      <section className="panel-soft" style={{ marginTop: '1.25rem' }}>
        <dl className="receipt" style={{ margin: 0, maxWidth: 'none' }}>
          <div><dt>Name</dt><dd>{p?.full_name || 'Not set'}</dd></div>
          <div><dt>Email</dt><dd>{user.email}</dd></div>
          <div><dt>Phone</dt><dd>{p?.phone ?? 'Not set'}</dd></div>
          <div><dt>Verification</dt><dd>Tier {p?.kyc_tier ?? 0} · {status} · <Link href="/dashboard/verification">{Number(p?.kyc_tier ?? 0) >= 2 ? 'View' : 'Verify now'}</Link></dd></div>
        </dl>
      </section>

      {p?.referral_code && (
        <>
          <h2>Invite friends</h2>
          <section className="panel-soft" style={{ display: 'grid', gap: '0.75rem' }}>
            {rule.enabled ? (
              <p>
                Earn <strong>{formatNGN(rule.bonus_ngn ?? 0)}</strong> when someone you invite makes their first deposit of {formatNGN(rule.min_deposit_ngn ?? 0)} or more within {rule.window_days ?? 30} days of joining.
                {Number(rule.referee_bonus_ngn) > 0 ? ` They get ${formatNGN(Number(rule.referee_bonus_ngn))} too.` : ''}
              </p>
            ) : (
              <p className="muted">Share your link. People who sign up with it are linked to your account.</p>
            )}
            <p className="token-code" style={{ fontSize: '1.15rem' }}>{p.referral_code}</p>
            <div className="inline-form"><CopyButton text={link} label="Copy invite link" /><CopyButton text={p.referral_code} label="Copy code" /></div>
            <dl className="stats" style={{ margin: 0 }}>
              <div><dt>People invited</dt><dd>{(invited ?? []).length}</dd></div>
              <div><dt>Rewarded</dt><dd>{rewarded}</dd></div>
              <div><dt>Referral earnings</dt><dd>{formatNGN(earnings)}</dd></div>
            </dl>
            {earnings > 0 && <ReferralClaim balance={earnings} minClaim={Number(rule.min_claim_ngn ?? 0)} />}
          </section>
        </>
      )}
    </>
  );
}
