import { NextRequest, NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { EMAIL_RE, newApprovalToken, sendApprovalEmail } from '@/lib/offerApprovalEmail';
import { serverErrorResponse } from '@/lib/serverError';

export const runtime = 'nodejs';

/*
 * Step 3 of the sequential approval: after the AVP and the candidate approve, HR enters the Business Head.
 * POST { candidateId, bhName, bhEmail, replyTo?, hrName? }
 * Can be called again (before the Business Head responds) to correct the email / resend —
 * the previous Business Head link stops working.
 */
export async function POST(req: NextRequest) {
  try { return await handlePost(req); }
  catch (err) { return serverErrorResponse('offer-approval/send-bh', err); }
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
  const actorName = userSnap.data()?.displayName || userSnap.data()?.name || hrEmail;

  const { candidateId, bhName, bhEmail, replyTo, hrName } = await req.json().catch(() => ({} as any));
  const name = String(bhName || '').trim();
  const email = String(bhEmail || '').trim();
  if (!candidateId) return NextResponse.json({ error: 'Missing candidateId.' }, { status: 400 });
  if (!name || !EMAIL_RE.test(email)) return NextResponse.json({ error: 'Business Head name and a valid email are required.' }, { status: 400 });

  const ref = adminDb.collection('candidates').doc(candidateId);
  const token = newApprovalToken();
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
  let form: any = null;
  let resend = false;

  // Old Business Head links for this candidate are revoked when a new one is issued
  const oldTokens = await adminDb.collection('offer_approval_tokens')
    .where('candidateId', '==', candidateId).where('approver', '==', 'bh').get();

  try {
    await adminDb.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const c: any = snap.data();
      const oa = c?.offerApproval;
      if (!oa) throw new Error('409:No approval request exists for this candidate.');
      if (oa.status !== 'Pending') throw new Error(`409:This approval request has already been ${String(oa.status).toLowerCase()}.`);
      if (oa.avp?.decision !== 'Approved') throw new Error('409:The AVP has not approved this offer yet.');
      // Requests already sent to the Business Head before the candidate step existed can still be resent
      if (oa.candidate?.decision !== 'Approved' && !oa.bh?.email) throw new Error('409:The candidate has not accepted the proposed CTC yet.');
      if (oa.bh?.decision) throw new Error(`409:The Business Head has already responded (${oa.bh.decision}).`);

      form = oa.form || c.offerApprovalForm || {};
      if (!form.candidateName) form = { ...form, candidateName: c.candidateName || '', designation: form.designation || c.candidateDesignation || '' };
      resend = !!oa.bh?.email;

      const now = Timestamp.now();
      oldTokens.docs.forEach(d => tx.delete(d.ref));
      tx.set(adminDb.collection('offer_approval_tokens').doc(token), { candidateId, approver: 'bh', createdAt: now });
      tx.update(ref, {
        'offerApproval.stage': 'bh',
        'offerApproval.bh': { name, email, decision: null, decidedAt: null, reason: '', sentAt: now, sentByEmail: hrEmail, sentByName: actorName },
        lastUpdated: now,
      });
    });
  } catch (err: any) {
    const m = /^(\d{3}):(.*)$/.exec(err?.message || '');
    if (m) return NextResponse.json({ error: m[2] }, { status: Number(m[1]) });
    console.error('[offer-approval/send-bh] Firestore write failed:', err);
    return NextResponse.json({ error: 'Could not create the approval request.' }, { status: 500 });
  }

  // Audit trail (best effort)
  try {
    await adminDb.collection('candidate_history').add({
      candidateId, stage: 'Offer Approval', action: resend ? 'offer-approval-bh-resent' : 'offer-approval-bh-sent',
      status: 'Sent to Business Head', feedback: `${name} <${email}>`,
      schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
      updatedBy: uid, updatedByName: actorName, updatedByRole: 'hr', updatedAt: Timestamp.now(),
    });
  } catch (e) { console.error('[offer-approval/send-bh] history write failed', e); }

  try {
    await sendApprovalEmail({ form, approverName: name, approverEmail: email, token, baseUrl, replyTo: replyTo || hrEmail, hrName: hrName || actorName });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[offer-approval/send-bh] SMTP send failed:', err);
    return NextResponse.json({ error: 'Business Head saved, but the email could not be sent. Please click Resend.' }, { status: 502 });
  }
}
