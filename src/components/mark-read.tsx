'use client';

import { useEffect } from 'react';
import { markAllRead } from '@/app/dashboard/notifications/actions';

/** Opening the inbox marks everything read, after the page has shown which ones were new. */
export function MarkRead({ unread }: { unread: number }) {
  useEffect(() => { if (unread > 0) { const t = setTimeout(() => { void markAllRead(); }, 1500); return () => clearTimeout(t); } }, [unread]);
  return null;
}
