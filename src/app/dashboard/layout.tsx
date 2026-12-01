import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { Icon } from '@/components/icons';
import { AppShell, type NavItem } from '@/components/app-shell';
import { SERVICE_LINKS } from '@/lib/services-nav';
import { logout } from '@/app/(auth)/actions';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const db = createAdminClient();
  const supabase = await createClient();
  const [{ data: profile }, { data: svc }, { count: unread }] = await Promise.all([
    db.from('profiles').select('is_suspended').eq('id', user.id).maybeSingle(),
    db.from('services').select('code, is_enabled'),
    supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('read', false),
  ]);
  const open = new Set((svc ?? []).filter((s) => s.is_enabled).map((s) => s.code));

  const main: NavItem[] = [
    { href: '/dashboard', label: 'Dashboard', icon: 'home', exact: true },
    { href: '/dashboard/wallet', label: 'Wallet', icon: 'wallet' },
    { href: '/dashboard/transactions', label: 'Transactions', icon: 'history', also: ['/dashboard/orders'] },
    { href: '/dashboard/notifications', label: 'Notifications', icon: 'bell', badge: unread ?? 0 },
  ];
  const services: NavItem[] = SERVICE_LINKS.map((s) => ({ href: s.href, label: s.label, icon: s.icon, disabled: !open.has(s.code) }));
  const bottom: NavItem[] = [
    { href: '/dashboard', label: 'Home', icon: 'home', exact: true },
    { href: '/dashboard/services', label: 'Services', icon: 'grid', also: SERVICE_LINKS.map((s) => s.href) },
    { href: '/dashboard/wallet', label: 'Wallet', icon: 'wallet' },
    { href: '/dashboard/transactions', label: 'History', icon: 'history', also: ['/dashboard/orders'] },
  ];

  return (
    <AppShell
      home="/dashboard"
      groups={[{ items: main }, { label: 'Services', items: services }]}
      footer={[
        { href: '/dashboard/profile', label: 'Profile', icon: 'user', also: ['/dashboard/verification'] },
        { href: '/dashboard/security', label: 'Security', icon: 'lock' },
      ]}
      logoutAction={logout}
      bottomNav={bottom}
      topRight={<>
        <Link href="/dashboard/notifications" className="menu-btn bell" aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}>
          <Icon name="bell" />{unread ? <span className="bell-dot">{unread > 9 ? '9+' : unread}</span> : null}
        </Link>
        <Link href="/dashboard/profile" className="menu-btn" aria-label="Profile"><Icon name="user" /></Link>
      </>}
    >
      {profile?.is_suspended && <p className="banner" role="alert">This account is suspended. Contact support to restore access.</p>}
      {children}
    </AppShell>
  );
}
