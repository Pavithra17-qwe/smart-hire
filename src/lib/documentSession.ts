import { adminDb } from '@/lib/firebaseAdmin';

export async function getSessionByToken(token: string) {
  if (!token || token.length < 20) return null;
  const snap = await adminDb
    .collection('candidates')
    .where('documentUploadToken', '==', token)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ref: d.ref, data: d.data() as any };
}

export type SessionState = 'valid' | 'expired' | 'submitted' | 'closed';

export function sessionState(d: any): SessionState {
  if (d.documentStatus === 'Uploaded' || d.documentStatus === 'Verified') return 'submitted';
  if (d.documentStatus !== 'Pending') return 'closed';
  const exp = d.documentUploadExpiresAt?.toMillis?.() ?? 0;
  if (!exp || exp < Date.now()) return 'expired';
  return 'valid';
}