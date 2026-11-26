import { redirect } from 'next/navigation';

/** Redirect back to an admin page with a message. Call outside try/catch (redirect throws by design). */
export function back(path: string, kind: 'notice' | 'error', message: string, extra: Record<string, string> = {}): never {
  const q = new URLSearchParams({ ...extra, [kind]: message });
  redirect(`${path}?${q.toString()}`);
}
