import { Logo } from '@/components/logo';
import { LegalLinks } from '@/components/legal-links';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-panel">
        <Logo height={30} />
        {children}
        <LegalLinks />
      </div>
    </main>
  );
}
