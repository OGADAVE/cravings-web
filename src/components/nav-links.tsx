'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const SERVICE_ROUTES = ['/dashboard/services', '/dashboard/airtime', '/dashboard/data', '/dashboard/electricity', '/dashboard/betting', '/dashboard/sms'];

const links = [
  { href: '/dashboard', label: 'Home', match: (p: string) => p === '/dashboard' },
  { href: '/dashboard/services', label: 'Services', match: (p: string) => SERVICE_ROUTES.some((r) => p.startsWith(r)) },
  { href: '/dashboard/wallet', label: 'Wallet', match: (p: string) => p.startsWith('/dashboard/wallet') },
  { href: '/dashboard/transactions', label: 'History', match: (p: string) => p.startsWith('/dashboard/transactions') || p.startsWith('/dashboard/orders') },
];

export function NavLinks({ showAdmin }: { showAdmin: boolean }) {
  const path = usePathname();
  const items = showAdmin ? [...links, { href: '/admin', label: 'Admin', match: (p: string) => p.startsWith('/admin') }] : links;
  return (
    <nav className="nav" aria-label="Main">
      {items.map((l) => (
        <Link key={l.href} href={l.href} aria-current={l.match(path) ? 'page' : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
