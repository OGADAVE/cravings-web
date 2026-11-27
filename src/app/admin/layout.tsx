import Link from 'next/link';
import { requireAdmin } from '@/lib/admin';
import { Logo } from '@/components/logo';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { role } = await requireAdmin();
  return (
    <div className="admin">
      <header className="admin-bar">
        <Logo height={24} href="/admin" />
        <nav className="admin-nav" aria-label="Admin">
          <Link href="/admin">Overview</Link>
          <Link href="/admin/setup">Setup</Link>
          <Link href="/admin/users">Users</Link>
          <Link href="/admin/transactions">Transactions</Link>
          <Link href="/admin/crypto">Crypto</Link>
          <Link href="/admin/withdrawals">Withdrawals</Link>
          <Link href="/admin/referrals">Referrals</Link>
          <Link href="/admin/reports">Reports</Link>
          <Link href="/admin/routing">Routing</Link>
          <Link href="/admin/pricing">Pricing</Link>
          <Link href="/admin/orders">Held orders</Link>
          {role === 'super_admin' && <Link href="/admin/team">Team</Link>}
          {role === 'super_admin' && <Link href="/admin/logs">Activity log</Link>}
        </nav>
        <span className="pill">{role.replace('_', ' ')}</span>
        <Link href="/dashboard" className="admin-back">Back to app</Link>
      </header>
      <main className="main">{children}</main>
    </div>
  );
}
