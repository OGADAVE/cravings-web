import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { hasPin, securitySettings } from '@/lib/pin';
import { PinSetupForm } from '@/components/pin-setup-form';
import { formatNGN } from '@/lib/format';

export const metadata = { title: 'Security' };

export default async function SecurityPage() {
  const user = await requireUser();
  const [has, settings] = await Promise.all([hasPin(user.id), securitySettings()]);
  return (
    <>
      <h1>Security</h1>
      <h2>Transaction PIN</h2>
      <section className="panel-soft" style={{ display: 'grid', gap: '0.75rem' }}>
        <p>
          <span className={`pill ${has ? 'pill-ok' : 'pill-pending'}`}>{has ? 'PIN is set' : 'No PIN yet'}</span>
        </p>
        <p className="muted">
          Your PIN protects your money if someone else gets into your account. You will be asked for it when you
          withdraw to a bank or send crypto{settings.tradesNeedPin ? ', trade crypto' : ''}, and for any purchase of {formatNGN(settings.purchaseThreshold)} or more.
          Five wrong tries lock it for 30 minutes. Never share it with anyone, including us: we will never ask for it.
        </p>
        <PinSetupForm hasPin={has} />
        <p className="muted">Forgot your PIN? Set a new one here with your account password.</p>
      </section>

      <h2>Password</h2>
      <section className="panel-soft">
        <p className="muted">To change your password we email you a link. <Link href="/forgot-password">Send me the link</Link></p>
      </section>
    </>
  );
}
