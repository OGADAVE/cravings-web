'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from './icons';
import { Logo } from './logo';
import { PinHost } from './pin-host';

export type NavItem = {
  href: string; label: string; icon: IconName;
  /** match only this exact path (otherwise this path and everything under it) */
  exact?: boolean;
  /** extra path prefixes that should also light this item up */
  also?: string[];
  disabled?: boolean;
  badge?: number;
};
export type NavGroup = { label?: string; items: NavItem[] };

/**
 * One frame for the customer app and the admin. On wide screens the menu is a fixed left sidebar; on narrow
 * screens it becomes a drawer opened by the hamburger button, so the full menu is always reachable.
 */
export function AppShell({ home, badge, groups, footer, logoutAction, bottomNav, topRight, children }: {
  home: string; badge?: string; groups: NavGroup[]; footer: NavItem[]; logoutAction: () => Promise<void>;
  bottomNav?: NavItem[]; topRight?: React.ReactNode; children: React.ReactNode;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);

  const active = (i: NavItem) =>
    i.exact ? path === i.href : [i.href, ...(i.also ?? [])].some((p) => path === p || path.startsWith(p + '/'));

  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);

  const link = (i: NavItem) =>
    i.disabled ? (
      <span key={i.href} className="side-link is-off" aria-disabled="true"><Icon name={i.icon} />{i.label}<span className="side-soon">Soon</span></span>
    ) : (
      <Link key={i.href} href={i.href} className="side-link" aria-current={active(i) ? 'page' : undefined}>
        <Icon name={i.icon} />{i.label}{i.badge ? <span className="side-badge" aria-label={`${i.badge} waiting`}>{i.badge}</span> : null}
      </Link>
    );

  return (
    <div className="app">
      <PinHost />
      <header className="app-top">
        <button type="button" className="menu-btn" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open} aria-controls="app-menu">
          <Icon name="menu" />
        </button>
        <Logo height={26} href={home} />
        <div className="app-top-right">{topRight}</div>
      </header>

      {open && <button type="button" className="scrim" aria-label="Close menu" onClick={() => setOpen(false)} />}

      <aside id="app-menu" className="side" data-open={open} aria-label="Menu">
        <div className="side-head">
          <Logo height={30} href={home} />
          <button type="button" className="menu-btn side-close" onClick={() => setOpen(false)} aria-label="Close menu"><Icon name="x" /></button>
        </div>
        {badge && <p className="side-role"><span className="pill">{badge}</span></p>}
        <nav className="side-scroll" aria-label="Main">
          {groups.map((g, gi) => (
            <div key={gi} className="side-group">
              {g.label && <p className="side-label">{g.label}</p>}
              {g.items.map(link)}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          {footer.map(link)}
          <form action={logoutAction}><button className="side-link side-logout"><Icon name="logout" />Log out</button></form>
        </div>
      </aside>

      <main className={`app-main${bottomNav ? ' has-bottom' : ''}`}>{children}</main>

      {bottomNav && (
        <nav className="bottom-nav" aria-label="Quick links">
          {bottomNav.map((i) => (
            <Link key={i.href} href={i.href} aria-current={active(i) ? 'page' : undefined}><Icon name={i.icon} />{i.label}</Link>
          ))}
        </nav>
      )}
    </div>
  );
}
