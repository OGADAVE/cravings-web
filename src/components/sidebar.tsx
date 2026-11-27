'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from './icons';
import { Logo } from './logo';

export type SideService = { code: string; label: string; href: string; icon: IconName; enabled: boolean };

const MAIN: { href: string; label: string; icon: IconName; exact?: boolean }[] = [
  { href: '/dashboard', label: 'Dashboard', icon: 'home', exact: true },
  { href: '/dashboard/wallet', label: 'Wallet', icon: 'wallet' },
  { href: '/dashboard/transactions', label: 'Transactions', icon: 'history' },
];

export function Sidebar({ services, showAdmin, logoutAction }: { services: SideService[]; showAdmin: boolean; logoutAction: () => Promise<void> }) {
  const path = usePathname();
  const on = (href: string, exact?: boolean) => (exact ? path === href : path.startsWith(href));

  return (
    <aside className="sidebar">
      <div className="sidebar-head"><Logo height={30} href="/dashboard" /></div>
      <nav className="side-scroll" aria-label="Main">
        {MAIN.map((l) => (
          <Link key={l.href} href={l.href} className="side-link" aria-current={on(l.href, l.exact) || (l.href === '/dashboard/transactions' && path.startsWith('/dashboard/orders')) ? 'page' : undefined}>
            <Icon name={l.icon} />{l.label}
          </Link>
        ))}
        <p className="side-label">Services</p>
        {services.map((s) =>
          s.enabled ? (
            <Link key={s.code} href={s.href} className="side-link" aria-current={on(s.href) ? 'page' : undefined}><Icon name={s.icon} />{s.label}</Link>
          ) : (
            <span key={s.code} className="side-link is-off" aria-disabled="true"><Icon name={s.icon} />{s.label}<span className="side-soon">Soon</span></span>
          ),
        )}
      </nav>
      <div className="side-foot">
        <Link href="/dashboard/profile" className="side-link" aria-current={on('/dashboard/profile') ? 'page' : undefined}><Icon name="user" />Profile</Link>
        {showAdmin && <Link href="/admin" className="side-link"><Icon name="shield" />Admin</Link>}
        <form action={logoutAction}><button className="side-link side-logout"><Icon name="logout" />Log out</button></form>
      </div>
    </aside>
  );
}

const MOBILE: { href: string; label: string; icon: IconName; match: (p: string) => boolean }[] = [
  { href: '/dashboard', label: 'Home', icon: 'home', match: (p) => p === '/dashboard' },
  { href: '/dashboard/services', label: 'Services', icon: 'grid', match: (p) => ['/dashboard/services', '/dashboard/airtime', '/dashboard/data', '/dashboard/electricity', '/dashboard/betting', '/dashboard/sms', '/dashboard/crypto'].some((r) => p.startsWith(r)) },
  { href: '/dashboard/wallet', label: 'Wallet', icon: 'wallet', match: (p) => p.startsWith('/dashboard/wallet') },
  { href: '/dashboard/transactions', label: 'History', icon: 'history', match: (p) => p.startsWith('/dashboard/transactions') || p.startsWith('/dashboard/orders') },
];

export function BottomNav() {
  const path = usePathname();
  return (
    <nav className="bottom-nav" aria-label="Main">
      {MOBILE.map((l) => (
        <Link key={l.href} href={l.href} aria-current={l.match(path) ? 'page' : undefined}><Icon name={l.icon} />{l.label}</Link>
      ))}
    </nav>
  );
}
