import Link from 'next/link';

export function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="Legal and support">
      <Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/support">Support</Link>
    </nav>
  );
}
