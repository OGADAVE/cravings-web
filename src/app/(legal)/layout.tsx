import Link from 'next/link';
import { Logo } from '@/components/logo';
import { LegalLinks } from '@/components/legal-links';
import { company } from '@/lib/company';

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="topbar">
        <Logo height={34} />
        <nav className="topbar-nav" aria-label="Account"><Link href="/login">Log in</Link><Link href="/register" className="btn btn-sm">Create account</Link></nav>
      </header>
      <main className="legal">{children}</main>
      <footer className="foot"><p>© {new Date().getFullYear()} {company.name}</p><LegalLinks /></footer>
    </>
  );
}
