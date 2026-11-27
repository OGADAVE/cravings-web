/** Date range for reports, in Lagos time (UTC+1). `from`/`to` are dates (YYYY-MM-DD, inclusive); otherwise the last N days. */
export function parseRange(sp: { range?: string; from?: string; to?: string }) {
  const lagosStart = (date: string) => new Date(`${date}T00:00:00+01:00`);
  const ok = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
  if (ok(sp.from) && ok(sp.to)) {
    const from = lagosStart(sp.from!);
    const to = new Date(lagosStart(sp.to!).getTime() + 86_400_000);
    if (to > from) return { from, to, label: `${sp.from} to ${sp.to}`, days: null as number | null };
  }
  const days = [7, 30, 90].includes(Number(sp.range)) ? Number(sp.range) : 30;
  const to = new Date();
  return { from: new Date(to.getTime() - days * 86_400_000), to: new Date(to.getTime() + 60_000), label: `last ${days} days`, days };
}

export function periodKey(day: string, by: 'day' | 'week' | 'month'): string {
  if (by === 'day') return day;
  if (by === 'month') return day.slice(0, 7);
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return `week of ${d.toISOString().slice(0, 10)}`;
}

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    // Spreadsheet formula injection guard for text only (numbers pass through untouched).
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
