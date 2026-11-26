import { Logo } from '@/components/logo';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-panel">
        <Logo height={30} />
        {children}
      </div>
    </main>
  );
}
