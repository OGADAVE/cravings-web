import { requireAdmin } from '@/lib/admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { AppShell, type NavGroup } from '@/components/app-shell';
import { logout } from '@/app/(auth)/actions';

export const dynamic = 'force-dynamic'; // the waiting counts in the menu must always be current

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { role } = await requireAdmin();
  const d = createAdminClient();
  const head = (t: string, f: (q: any) => any) => f(d.from(t).select('id', { count: 'exact', head: true }));
  const [held, wd, kyc, crypto] = await Promise.all([
    head('vtu_orders', (q) => q.eq('status', 'needs_review')),
    head('bank_withdrawals', (q) => q.eq('status', 'needs_review')),
    head('kyc_submissions', (q) => q.eq('status', 'pending')),
    head('crypto_transfers', (q) => q.eq('status', 'pending')),
  ]);

  const groups: NavGroup[] = [
    { items: [
      { href: '/admin', label: 'Overview', icon: 'home', exact: true },
      { href: '/admin/setup', label: 'Setup', icon: 'check' },
    ] },
    { label: 'Operations', items: [
      { href: '/admin/users', label: 'Users', icon: 'users', badge: kyc.count ?? 0 },
      { href: '/admin/transactions', label: 'Transactions', icon: 'receipt' },
      { href: '/admin/orders', label: 'Held orders', icon: 'inbox', badge: held.count ?? 0 },
      { href: '/admin/withdrawals', label: 'Withdrawals', icon: 'bank', badge: wd.count ?? 0 },
      { href: '/admin/referrals', label: 'Referrals', icon: 'gift' },
    ] },
    { label: 'Business', items: [
      { href: '/admin/routing', label: 'Routing', icon: 'sliders' },
      { href: '/admin/pricing', label: 'Pricing', icon: 'tag' },
      { href: '/admin/crypto', label: 'Crypto', icon: 'coin', badge: crypto.count ?? 0 },
      { href: '/admin/reports', label: 'Reports', icon: 'chart' },
    ] },
    ...(role === 'super_admin' ? [{ label: 'Administration', items: [
      { href: '/admin/team', label: 'Team', icon: 'shield' as const },
      { href: '/admin/safety', label: 'Safety', icon: 'lock' as const },
      { href: '/admin/logs', label: 'Activity log', icon: 'list' as const },
    ] }] : []),
  ];

  return (
    <AppShell
      home="/admin"
      badge={`Admin · ${role.replace('_', ' ')}`}
      groups={groups}
      footer={[{ href: '/dashboard', label: 'Back to app', icon: 'arrow-left', exact: true }]}
      logoutAction={logout}
    >
      {children}
    </AppShell>
  );
}
