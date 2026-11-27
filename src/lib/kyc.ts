export type KycKind = 'id_document' | 'selfie' | 'proof_of_address';

export const KIND_INFO: Record<KycKind, { title: string; hint: string; imageOnly?: boolean }> = {
  id_document: { title: 'Government ID', hint: 'A clear photo or scan of your NIN slip, international passport, driver\u2019s licence or voter\u2019s card. All four corners must be visible.' },
  selfie: { title: 'Selfie', hint: 'A recent photo of your face in good light. No filters or sunglasses.', imageOnly: true },
  proof_of_address: { title: 'Proof of address', hint: 'A utility bill, bank statement or tenancy agreement from the last 3 months, showing your name and address.' },
};

/** Each tier needs the listed documents, and the tier before it. */
export const TIERS: Record<number, { kinds: KycKind[]; summary: string }> = {
  1: { kinds: ['id_document', 'selfie'], summary: 'Confirms who you are' },
  2: { kinds: ['proof_of_address'], summary: 'Confirms where you live, for higher limits' },
};
export const MAX_TIER = 2;

/** Vercel functions accept bodies up to about 4.5 MB, so stay under it. Photos are shrunk in the browser first. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export function sniffMime(b: Uint8Array): 'image/jpeg' | 'image/png' | 'application/pdf' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  return null;
}
export const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
