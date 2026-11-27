import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { KycForm } from '@/components/kyc-form';
import { KIND_INFO, MAX_TIER, TIERS } from '@/lib/kyc';
import { loadWithdrawalConfig } from '@/lib/withdrawals';
import { formatDate, formatNGN } from '@/lib/format';

export const metadata = { title: 'Verification' };

export default async function VerificationPage() {
  const user = await requireUser();
  const supabase = await createClient();
  const admin = createAdminClient();
  const cfg = await loadWithdrawalConfig();

  const [{ data: profile }, { data: subs }, { data: files }] = await Promise.all([
    supabase.from('profiles').select('kyc_tier, kyc_status').eq('id', user.id).maybeSingle(),
    supabase.from('kyc_submissions').select('id, tier, status, review_note, created_at').order('created_at', { ascending: false }).limit(5),
    admin.from('kyc_files').select('kind').eq('user_id', user.id).is('submission_id', null),
  ]);
  const tier = Number(profile?.kyc_tier ?? 0);
  const next = tier + 1;
  const latest = subs?.[0];
  const pending = subs?.some((s) => s.status === 'pending');
  const uploaded = new Set((files ?? []).map((f) => f.kind));
  const limitFor = (t: number) => cfg.dailyLimits[String(t)];

  return (
    <>
      <div className="dash-head"><h1>Verification</h1><span className="tier">Tier {tier}</span></div>
      <p className="muted"><Link href="/dashboard/profile">Back to profile</Link></p>

      <section className="panel-soft" style={{ marginTop: '1.25rem' }}>
        <ul className="rows flush">
          {Object.entries(TIERS).map(([t, info]) => (
            <li key={t}>
              <div>
                <p className="rows-title" style={{ textTransform: 'none' }}>Tier {t}</p>
                <p className="muted">{info.summary}: {info.kinds.map((k) => KIND_INFO[k].title).join(' and ')}</p>
                {limitFor(Number(t)) ? <p className="muted">Withdraw up to {formatNGN(limitFor(Number(t)))} a day</p> : null}
              </div>
              <span className={`pill ${tier >= Number(t) ? 'pill-ok' : ''}`}>{tier >= Number(t) ? 'Done' : 'Not yet'}</span>
            </li>
          ))}
        </ul>
      </section>

      {tier >= MAX_TIER ? (
        <p className="banner banner-ok" style={{ marginTop: '1.25rem' }}>You are fully verified.</p>
      ) : pending ? (
        <p className="banner" style={{ marginTop: '1.25rem' }} role="status"><strong>Your documents are being reviewed.</strong> We will notify you when there is a decision.</p>
      ) : (
        <>
          {latest?.status === 'rejected' && (
            <p className="banner banner-err" style={{ marginTop: '1.25rem' }} role="alert">
              <strong>Your last submission was not approved.</strong>{latest.review_note ? ` ${latest.review_note}` : ''} You can upload new documents below.
            </p>
          )}
          <h2>Get to Tier {next}</h2>
          <KycForm slots={TIERS[next].kinds.map((k) => ({ kind: k, title: KIND_INFO[k].title, hint: KIND_INFO[k].hint, imageOnly: Boolean(KIND_INFO[k].imageOnly), uploaded: uploaded.has(k) }))} />
        </>
      )}

      {(subs ?? []).length > 0 && (
        <>
          <h2>History</h2>
          <ul className="rows">
            {subs!.map((s) => (
              <li key={s.id}>
                <div><p className="rows-title" style={{ textTransform: 'none' }}>Tier {s.tier}</p><p className="muted">{formatDate(s.created_at)}</p></div>
                <span className={`pill pill-${s.status === 'approved' ? 'success' : s.status === 'rejected' ? 'failed' : 'pending'}`}>{s.status === 'approved' ? 'Approved' : s.status === 'rejected' ? 'Not approved' : 'In review'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
