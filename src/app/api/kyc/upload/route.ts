import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { EXT, KIND_INFO, MAX_TIER, MAX_UPLOAD_BYTES, sniffMime, TIERS, type KycKind } from '@/lib/kyc';

export const maxDuration = 30;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const kind = String(form?.get('kind') ?? '') as KycKind;
  const file = form?.get('file');
  if (!form || !(file instanceof File) || !(kind in KIND_INFO)) return NextResponse.json({ error: 'Choose a file to upload.' }, { status: 400 });

  const d = createAdminClient();
  const { data: profile } = await d.from('profiles').select('kyc_tier, is_suspended').eq('id', user.id).maybeSingle();
  if (!profile || profile.is_suspended) return NextResponse.json({ error: 'This account cannot upload documents.' }, { status: 403 });
  const next = Number(profile.kyc_tier) + 1;
  if (next > MAX_TIER) return NextResponse.json({ error: 'You are already fully verified.' }, { status: 409 });
  if (!TIERS[next].kinds.includes(kind)) return NextResponse.json({ error: 'That document is not needed for your next tier.' }, { status: 400 });

  const { count: pending } = await d.from('kyc_submissions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'pending');
  if (pending) return NextResponse.json({ error: 'Your documents are already being reviewed.' }, { status: 409 });

  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: 'The file must be under 4 MB.' }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffMime(bytes); // trust the file's contents, not the name or the type the browser claims
  if (!mime || (KIND_INFO[kind].imageOnly && mime === 'application/pdf')) {
    return NextResponse.json({ error: KIND_INFO[kind].imageOnly ? 'Upload a JPG or PNG photo.' : 'Upload a JPG, PNG or PDF.' }, { status: 415 });
  }

  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count: recent } = await d.from('kyc_files').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', since);
  if ((recent ?? 0) >= 20) return NextResponse.json({ error: 'Too many uploads today. Try again tomorrow.' }, { status: 429 });

  const path = `${user.id}/${crypto.randomUUID()}.${EXT[mime]}`;
  const up = await d.storage.from('kyc-documents').upload(path, bytes, { contentType: mime, upsert: false });
  if (up.error) return NextResponse.json({ error: 'Could not store the file. Please try again.' }, { status: 500 });

  const ins = await d.from('kyc_files').insert({ user_id: user.id, kind, path, mime, size_bytes: bytes.length, original_name: file.name.slice(0, 120) }).select('id').single();
  if (ins.error || !ins.data) {
    await d.storage.from('kyc-documents').remove([path]);
    return NextResponse.json({ error: 'Could not record the file. Please try again.' }, { status: 500 });
  }

  // Replacing a document removes the earlier unsubmitted one.
  const { data: old } = await d.from('kyc_files').select('id, path').eq('user_id', user.id).eq('kind', kind).is('submission_id', null).neq('id', ins.data.id);
  if (old?.length) {
    await d.storage.from('kyc-documents').remove(old.map((o) => o.path));
    await d.from('kyc_files').delete().in('id', old.map((o) => o.id));
  }
  return NextResponse.json({ id: ins.data.id, kind, name: file.name });
}
