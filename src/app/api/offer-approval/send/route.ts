import { NextRequest, NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
// ⚠ Make sure firebaseAdmin exports adminDb (Firestore admin instance) alongside adminAuth.
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { EMAIL_RE, approvalFormSnapshot, newApprovalToken, sendApprovalEmail } from '@/lib/offerApprovalEmail';
import { serverErrorResponse } from '@/lib/serverError';

export const runtime = 'nodejs';

/*
 * Step 1 of the sequential approval: the request goes to the AVP ONLY.
 * After the AVP approves, HR sends the proposed CTC to the candidate (/send-candidate);
 * after the candidate approves, HR enters the Business Head (/send-bh).
 * Can be called again until the AVP approves (e.g. Resend after an AVP rejection) —
 * the previous AVP link stops working.
 */
export async function POST(req: NextRequest) {
  try { return await handlePost(req); }
  catch (err) { return serverErrorResponse('offer-approval/send', err); }
}

async function handlePost(req: NextRequest) {
  // ── Auth: HR only ──
  let uid = '';
  let hrEmail = '';
  try {
    const idToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await adminAuth.verifyIdToken(idToken);
    uid = decoded.uid; hrEmail = decoded.email || '';
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userSnap = await adminDb.collection('users').doc(uid).get();
  if (userSnap.data()?.role !== 'hr') return NextResponse.json({ error: 'Only HR can send approval requests.' }, { status: 403 });

  const { form: f, replyTo, hrName, candidateId } = await req.json().catch(() => ({} as any));
  if (!f || !candidateId) return NextResponse.json({ error: 'Missing form data or candidateId.' }, { status: 400 });

  if (!f.avpName?.trim() || !EMAIL_RE.test(f.avpEmail || '')) {
    return NextResponse.json({ error: 'AVP name and a valid email are required.' }, { status: 400 });
  }

  const avpToken = newApprovalToken();
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
  const form = approvalFormSnapshot(f);
  const ref = adminDb.collection('candidates').doc(candidateId);
  let resend = false;

  // Tokens live in a server-only collection (never readable by clients).
  // The candidate doc only stores names/decisions, so HR users cannot approve on someone's behalf.
  try {
    // Old AVP links for this candidate are revoked when a new one is issued
    const oldTokens = await adminDb.collection('offer_approval_tokens')
      .where('candidateId', '==', candidateId).where('approver', '==', 'avp').get();

    await adminDb.runTransaction(async tx => {
      const c: any = (await tx.get(ref)).data();
      if (!c) throw new Error('404:Candidate not found.');
      const oa = c.offerApproval;
      if (oa?.avp?.decision === 'Approved') throw new Error('409:The AVP has already approved this offer.');
      resend = !!oa;

      const now = Timestamp.now();
      oldTokens.docs.forEach(d => tx.delete(d.ref));
      tx.set(adminDb.collection('offer_approval_tokens').doc(avpToken), { candidateId, approver: 'avp', createdAt: now });
      tx.update(ref, {
        offerApproval: {
          status: 'Pending',
          // 'avp' → 'awaiting-candidate' (AVP approved) → 'candidate' (CTC sent) → 'awaiting-bh' (candidate approved) → 'bh'
          stage: 'avp',
          sentAt: now,
          sentByEmail: hrEmail || replyTo || '',
          sentByName: hrName || '',
          form,                           // reused for the Business Head email
          avp: { name: f.avpName.trim(), email: f.avpEmail.trim(), decision: null, decidedAt: null, reason: '' },
          candidate: null,
          bh: null,
        },
        ...(resend ? { offerApprovalForm: f } : {}),
        // The AVP had rejected → reopen the candidate
        ...(oa?.status === 'Rejected' ? {
          finalStatus: oa.prevFinalStatus || 'In Progress',
          rejectionDate: FieldValue.delete(),
          offerApprovalFeedback: FieldValue.delete(),
        } : {}),
        lastUpdated: now,
      });
    });
  } catch (err: any) {
    const m = /^(\d{3}):(.*)$/.exec(err?.message || '');
    if (m) return NextResponse.json({ error: m[2] }, { status: Number(m[1]) });
    return serverErrorResponse('offer-approval/send', err);
  }

  // Audit trail for resends (best effort)
  if (resend) {
    try {
      const actorName = userSnap.data()?.displayName || userSnap.data()?.name || hrEmail;
      await adminDb.collection('candidate_history').add({
        candidateId, stage: 'Offer Approval', action: 'offer-approval-avp-resent',
        status: 'Resent to AVP', feedback: `${f.avpName.trim()} <${f.avpEmail.trim()}>`,
        schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
        updatedBy: uid, updatedByName: actorName, updatedByRole: 'hr', updatedAt: Timestamp.now(),
      });
    } catch (e) { console.error('[offer-approval] history write failed', e); }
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
