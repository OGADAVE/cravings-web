export type HttpResult =
  | { kind: 'response'; status: number; json: any }
  | { kind: 'no_response'; reason: 'timeout' | 'network' };

/** Never throws. A request that may have reached the provider but got no usable answer is reported as no_response. */
export async function http(url: string, init: RequestInit = {}, timeoutMs = 25_000): Promise<HttpResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      /* unreadable body: json stays null */
    }
    return { kind: 'response', status: res.status, json };
  } catch {
    return { kind: 'no_response', reason: ctrl.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

export const jsonHeaders = { 'Content-Type': 'application/json' } as const;
export const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
};
