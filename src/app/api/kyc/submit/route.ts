import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { KIND_INFO, MAX_TIER, TIERS } from '@/lib/kyc';

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please log in again.' }, { status: 401 });

  const d = createAdminClient();
  const { data: profile } = await d.from('profiles').select('kyc_tier, is_suspended').eq('id', user.id).maybeSingle();
  if (!profile || profile.is_suspended) return NextResponse.json({ error: 'This account cannot submit documents.' }, { status: 403 });
  const next = Number(profile.kyc_tier) + 1;
  if (next > MAX_TIER) return NextResponse.json({ error: 'You are already fully verified.' }, { status: 409 });

  const { count: pending } = await d.from('kyc_submissions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'pending');
  if (pending) return NextResponse.json({ error: 'Your documents are already being reviewed.' }, { status: 409 });

  const { data: files } = await d.from('kyc_files').select('id, kind, path, mime, size_bytes, created_at').eq('user_id', user.id).is('submission_id', null).order('created_at', { ascending: false });
  const latest = new Map<string, NonNullable<typeof files>[number]>();
  for (const f of files ?? []) if (!latest.has(f.kind)) latest.set(f.kind, f);
  const missing = TIERS[next].kinds.filter((k) => !latest.has(k));
  if (missing.length) return NextResponse.json({ error: `Still needed: ${missing.map((k) => KIND_INFO[k].title).join(', ')}.` }, { status: 400 });

  const chosen = TIERS[next].kinds.map((k) => latest.get(k)!);
  const sub = await d.from('kyc_submissions').insert({
    user_id: user.id, tier: next, status: 'pending',
    documents: chosen.map((f) => ({ kind: f.kind, path: f.path, mime: f.mime, size: f.size_bytes })),
  }).select('id').single();
  if (sub.error || !sub.data) return NextResponse.json({ error: 'Could not submit. Please try again.' }, { status: 500 });

  await d.from('kyc_files').update({ submission_id: sub.data.id }).in('id', chosen.map((f) => f.id));
  await d.from('profiles').update({ kyc_status: 'pending' }).eq('id', user.id);
  return NextResponse.json({ ok: true }, { status: 201 });
}
