import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireUser } from '@/lib/auth';
import { Icon } from '@/components/icons';
import { SERVICE_LINKS } from '@/lib/services-nav';

export const metadata = { title: 'Services' };

export default async function ServicesPage() {
  await requireUser();
  const { data } = await createAdminClient().from('services').select('code, is_enabled');
  const open = new Set((data ?? []).filter((s) => s.is_enabled).map((s) => s.code));
  return (
    <>
      <h1>Services</h1>
      <section className="panel-soft" style={{ marginTop: '1.25rem' }}>
        <ul className="rows flush">
          {SERVICE_LINKS.map((s) => (
            <li key={s.code}>
              <span className="tile-icon" style={{ width: '2.6rem', height: '2.6rem', flex: 'none' }}><Icon name={s.icon} /></span>
              <div style={{ flex: 1 }}>
                <p className="rows-title">{open.has(s.code) ? <Link href={s.href}>{s.label}</Link> : s.label}</p>
                <p className="muted">{s.text}</p>
              </div>
              <span className={`pill ${open.has(s.code) ? 'pill-ok' : ''}`}>{open.has(s.code) ? 'Open' : 'Coming soon'}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
