import { requireUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { Logo } from '@/components/logo';
import { Icon } from '@/components/icons';
import { BottomNav, Sidebar } from '@/components/sidebar';
import { SERVICE_LINKS } from '@/lib/services-nav';
import { logout } from '@/app/(auth)/actions';
import Link from 'next/link';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const db = createAdminClient();
  const [{ data: profile }, { data: svc }] = await Promise.all([
    db.from('profiles').select('is_admin, is_suspended').eq('id', user.id).maybeSingle(),
    db.from('services').select('code, is_enabled'),
  ]);
  const open = new Set((svc ?? []).filter((s) => s.is_enabled).map((s) => s.code));
  const services = SERVICE_LINKS.map((s) => ({ code: s.code, label: s.label, href: s.href, icon: s.icon, enabled: open.has(s.code) }));

  return (
    <div className="shell">
      <header className="mobile-top">
        <Logo height={28} href="/dashboard" />
        <div className="mobile-top-actions">
          <Link href="/dashboard/profile" className="icon-btn" aria-label="Profile"><Icon name="user" /></Link>
          <form action={logout}><button className="icon-btn" aria-label="Log out"><Icon name="logout" /></button></form>
        </div>
      </header>
      <Sidebar services={services} showAdmin={Boolean(profile?.is_admin)} logoutAction={logout} />
      <main className="main">
        {profile?.is_suspended && (
          <p className="banner" role="alert">This account is suspended. Contact support to restore access.</p>
        )}
        {children}
      </main>
      <BottomNav />
    </div>
  );
}
