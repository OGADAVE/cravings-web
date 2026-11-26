import { requireUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { Logo } from '@/components/logo';
import { NavLinks } from '@/components/nav-links';
import { logout } from '@/app/(auth)/actions';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const { data: profile } = await createAdminClient()
    .from('profiles').select('is_admin, is_suspended').eq('id', user.id).maybeSingle();

  return (
    <div className="shell">
      <header className="mobile-top">
        <Logo height={26} href="/dashboard" />
        <form action={logout}><button className="btn-ghost">Log out</button></form>
      </header>
      <aside className="sidebar">
        <Logo height={26} href="/dashboard" />
        <NavLinks showAdmin={Boolean(profile?.is_admin)} />
        <form action={logout} className="sidebar-foot">
          <button className="btn-ghost">Log out</button>
        </form>
      </aside>
      <main className="main">
        {profile?.is_suspended && (
          <p className="banner" role="alert">This account is suspended. Contact support to restore access.</p>
        )}
        {children}
      </main>
    </div>
  );
}
