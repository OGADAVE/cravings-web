'use client';

import { useState } from 'react';

type Slot = { kind: string; title: string; hint: string; imageOnly: boolean; uploaded: boolean };
const MAX_BYTES = 4 * 1024 * 1024;

/** Phone photos are often 5 to 10 MB. Shrink them in the browser so they fit and upload fast. */
async function shrink(file: File): Promise<File | Blob> {
  if (!file.type.startsWith('image/')) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}

export function KycForm({ slots }: { slots: Slot[] }) {
  const [done, setDone] = useState<Record<string, string>>(Object.fromEntries(slots.filter((s) => s.uploaded).map((s) => [s.kind, 'Uploaded earlier'])));
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function upload(slot: Slot, file: File | undefined) {
    if (!file) return;
    setErrors((e) => ({ ...e, [slot.kind]: '' }));
    setBusy(slot.kind);
    const prepared = await shrink(file);
    if (prepared.size > MAX_BYTES) { setBusy(null); return setErrors((e) => ({ ...e, [slot.kind]: 'That file is too large. Use a smaller photo or a PDF under 4 MB.' })); }
    const fd = new FormData();
    fd.append('kind', slot.kind);
    fd.append('file', prepared, file.name);
    try {
      const res = await fetch('/api/kyc/upload', { method: 'POST', body: fd });
      const j = await res.json().catch(() => ({}));
      if (res.ok) setDone((d) => ({ ...d, [slot.kind]: file.name })); else setErrors((e) => ({ ...e, [slot.kind]: j.error ?? 'Upload failed.' }));
    } catch {
      setErrors((e) => ({ ...e, [slot.kind]: 'Could not reach the server. Check your connection.' }));
    }
    setBusy(null);
  }

  async function submit() {
    setSubmitError(null); setSending(true);
    try {
      const res = await fetch('/api/kyc/submit', { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (res.ok) { window.location.reload(); return; }
      setSubmitError(j.error ?? 'Could not submit.');
    } catch { setSubmitError('Could not reach the server. Check your connection.'); }
    setSending(false);
  }

  const ready = slots.every((s) => done[s.kind]);
  return (
    <div className="form">
      {slots.map((s) => (
        <div key={s.kind} className="panel-soft" style={{ display: 'grid', gap: '0.5rem' }}>
          <p className="rows-title" style={{ textTransform: 'none' }}>{s.title} {done[s.kind] && <span className="pill pill-ok">Uploaded</span>}</p>
          <p className="muted">{s.hint}</p>
          <input className="input" type="file" accept={s.imageOnly ? 'image/jpeg,image/png' : 'image/jpeg,image/png,application/pdf'}
            {...(s.kind === 'selfie' ? { capture: 'user' } : {})} disabled={busy === s.kind || sending}
            onChange={(e: any) => upload(s, e.target.files?.[0])} aria-label={`Upload ${s.title}`} />
          {busy === s.kind && <p className="muted" role="status">Uploading…</p>}
          {done[s.kind] && busy !== s.kind && <p className="muted">{done[s.kind]}</p>}
          {errors[s.kind] && <p className="form-error" role="alert">{errors[s.kind]}</p>}
        </div>
      ))}
      {submitError && <p className="form-error" role="alert">{submitError}</p>}
      <button className="btn" disabled={!ready || sending || busy !== null} onClick={submit}>{sending ? 'Submitting…' : 'Submit for review'}</button>
      <p className="muted">Your documents are stored privately and only used to verify your identity.</p>
    </div>
  );
}
