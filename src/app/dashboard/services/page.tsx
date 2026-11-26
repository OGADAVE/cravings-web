import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireUser } from '@/lib/auth';

export const metadata = { title: 'Services' };

const SERVICES = [
  { code: 'airtime', name: 'Airtime', text: 'Top up any network', href: '/dashboard/airtime' },
  { code: 'data', name: 'Data', text: 'Bundles for every network', href: '/dashboard/data' },
  { code: 'electricity', name: 'Electricity', text: 'Pay your meter and get your token', href: '/dashboard/electricity' },
  { code: 'betting', name: 'Betting', text: 'Fund your betting account', href: '/dashboard/betting' },
  { code: 'bulk_sms', name: 'Bulk SMS', text: 'Message many people at once', href: '/dashboard/sms' },
];

export default async function ServicesPage() {
  await requireUser();
  const { data } = await createAdminClient().from('services').select('code, is_enabled');
  const open = new Set((data ?? []).filter((s) => s.is_enabled).map((s) => s.code));
  return (
    <>
      <h1>Services</h1>
      <ul className="services">
        {SERVICES.map((s) => (
          <li key={s.code}>
            <span className="services-name">{open.has(s.code) ? <Link href={s.href}>{s.name}</Link> : s.name}</span>
            <span className="services-note">{s.text}</span>
            <span className={`pill ${open.has(s.code) ? 'pill-ok' : ''}`}>{open.has(s.code) ? 'Open' : 'Coming soon'}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
