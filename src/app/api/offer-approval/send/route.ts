import { NextRequest, NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
// ⚠ Make sure firebaseAdmin exports adminDb (Firestore admin instance) alongside adminAuth.
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { EMAIL_RE, approvalFormSnapshot, newApprovalToken, sendApprovalEmail } from '@/lib/offerApprovalEmail';

export const runtime = 'nodejs';

/*
 * Step 1 of the sequential approval: the request goes to the AVP ONLY.
 * After the AVP approves, HR enters the Business Head on the candidate page
 * → /api/offer-approval/send-bh emails the Business Head.
 */
export async function POST(req: NextRequest) {
  // ── Auth: only a signed-in user may trigger this ──
  let hrEmail = '';
  try {
    const idToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await adminAuth.verifyIdToken(idToken);
    hrEmail = decoded.email || '';
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { form: f, replyTo, hrName, candidateId } = await req.json().catch(() => ({} as any));
  if (!f || !candidateId) return NextResponse.json({ error: 'Missing form data or candidateId.' }, { status: 400 });

  if (!f.avpName?.trim() || !EMAIL_RE.test(f.avpEmail || '')) {
    return NextResponse.json({ error: 'AVP name and a valid email are required.' }, { status: 400 });
  }

  const avpToken = newApprovalToken();
  const baseUrl  = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
  const form = approvalFormSnapshot(f);

  // Tokens live in a server-only collection (never readable by clients).
  // The candidate doc only stores names/decisions, so HR users cannot approve on someone's behalf.
  try {
    const now = Timestamp.now();
    const batch = adminDb.batch();
    batch.set(adminDb.collection('offer_approval_tokens').doc(avpToken), { candidateId, approver: 'avp', createdAt: now });
    batch.update(adminDb.collection('candidates').doc(candidateId), {
      offerApproval: {
        status: 'Pending',
        stage: 'avp',                   // 'avp' → 'awaiting-bh' (AVP approved) → 'bh' (sent to Business Head)
        sentAt: now,
        sentByEmail: hrEmail || replyTo || '',
        sentByName: hrName || '',
        form,                           // reused for the Business Head email
        avp: { name: f.avpName.trim(), email: f.avpEmail.trim(), decision: null, decidedAt: null, reason: '' },
        bh: null,
      },
    });
    await batch.commit();
  } catch (err) {
    console.error('[offer-approval] Firestore write failed:', err);
    return NextResponse.json({ error: 'Could not create the approval request.' }, { status: 500 });
  }

  try {
    await sendApprovalEmail({
      form, approverName: f.avpName.trim(), approverEmail: f.avpEmail.trim(),
      token: avpToken, baseUrl, replyTo, hrName,
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[offer-approval] SMTP send failed:', err);
    return NextResponse.json({ error: 'Email could not be sent. Please try again.' }, { status: 502 });
  }
}
