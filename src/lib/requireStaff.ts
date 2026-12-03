import { NextRequest } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';

// Roles allowed to approve / reject documents and update background checks
export const DOC_VERIFICATION_ROLES = ['hr', 'admin'];

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type StaffUser = { uid: string; email: string; name: string; role: string };

/** Verifies the Firebase ID token (Authorization: Bearer …) and the user's role in `users/{uid}`. */
export async function requireStaff(req: NextRequest, roles: string[] = DOC_VERIFICATION_ROLES): Promise<StaffUser> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Please sign in again.');

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(m[1]);
  } catch {
    throw new HttpError(401, 'Your session has expired. Please sign in again.');
  }

  const snap = await adminDb.collection('users').doc(decoded.uid).get();
  const d: any = snap.exists ? snap.data() : {};
  const role = String(d.role || '').toLowerCase().trim();
  if (!roles.includes(role)) throw new HttpError(403, 'You are not authorised to perform this action.');
  if (d.status && d.status !== 'Active') throw new HttpError(403, 'Your account is not active.');

  const email = decoded.email || d.email || d.emailAddress || '';
  return { uid: decoded.uid, email, name: d.displayName || d.name || d.fullName || decoded.name || email || 'HR', role };
}
