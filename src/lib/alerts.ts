import 'server-only';
import { http, jsonHeaders } from '@/lib/purchases/http';
import { rateLimit } from '@/lib/rate-limit';

/**
 * Posts a short message to ALERT_WEBHOOK_URL (a Slack or Discord incoming webhook). The same problem is only
 * reported once every 6 hours, so a provider outage does not flood the channel. Never throws.
 */
export async function sendAlert(key: string, text: string): Promise<void> {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  try {
    if (!(await rateLimit(`alert:${key}`, 1, 6 * 3600))) return;
    await http(url, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ text: `[Cravings] ${text}`, content: `[Cravings] ${text}` }) }, 5000);
  } catch (e) {
    console.error('alert failed', e);
  }
}
