import { requireUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { MarkRead } from '@/components/mark-read';

export const metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  await requireUser();
  const supabase = await createClient();
  const { data: items } = await supabase.from('notifications').select('id, type, title, body, read, created_at').order('created_at', { ascending: false }).limit(50);
  const unread = (items ?? []).filter((n) => !n.read).length;

  return (
    <>
      <h1>Notifications</h1>
      <MarkRead unread={unread} />
      <section className="panel-soft" style={{ marginTop: '1.25rem' }}>
        {(items ?? []).length === 0 ? (
          <div className="empty-panel"><strong>Nothing yet</strong><span className="muted">Updates about your orders, deposits and account will appear here</span></div>
        ) : (
          <ul className="rows flush">
            {items!.map((n) => (
              <li key={n.id} className={n.read ? '' : 'notif-new'} style={{ alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                  <p className="rows-title" style={{ textTransform: 'none' }}>{!n.read && <span className="dot" aria-label="New" />}{n.title}</p>
                  {n.body && <p className="muted">{n.body}</p>}
                </div>
                <span className="muted" style={{ whiteSpace: 'nowrap' }}>{formatDate(n.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
