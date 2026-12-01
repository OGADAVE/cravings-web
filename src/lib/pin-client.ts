/** Browser-side helper: any request that answers "PIN needed" pops the PIN box and is retried with the PIN. */
export type Waiter = { resolve: (pin: string | null) => void; message?: string };
let host: ((w: Waiter) => void) | null = null;

export function registerPinHost(fn: ((w: Waiter) => void) | null) { host = fn; }

export function requestPin(message?: string): Promise<string | null> {
  return new Promise((resolve) => { if (!host) return resolve(null); host({ resolve, message }); });
}

export type JsonResult<T> = { ok: boolean; status: number; data: T & { error?: string; code?: string; networkError?: boolean } };

/**
 * POST JSON. The first attempt carries no PIN. If the server answers "PIN required" (428) or "wrong PIN" (401), the PIN box
 * opens and the same request is sent again with the PIN. Nothing has happened server-side before the PIN is accepted, so
 * the retry cannot double anything; money-moving requests also carry an idempotency key.
 */
export async function postJson<T = any>(url: string, body: unknown): Promise<JsonResult<T>> {
  let pin: string | undefined;
  for (let attempt = 0; attempt < 6; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pin ? { ...(body as object), pin } : body) });
    } catch {
      return { ok: false, status: 0, data: { error: 'Could not reach the server. Check your connection.', networkError: true } as any };
    }
    const data = await res.json().catch(() => ({}));
    const wrongPin = res.status === 401 && data.code === 'pin_invalid';
    if (res.status === 428 || wrongPin) {
      const entered = await requestPin(wrongPin ? data.error : undefined);
      if (!entered) return { ok: false, status: 0, data: { error: 'Cancelled.' } as any };
      pin = entered;
      continue;
    }
    return { ok: res.ok, status: res.status, data };
  }
  return { ok: false, status: 0, data: { error: 'Too many attempts.' } as any };
}
