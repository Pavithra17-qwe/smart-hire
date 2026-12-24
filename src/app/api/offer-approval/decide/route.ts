// src/app/api/offer-approval/decide/route.ts
import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebaseAdmin';
import { acceptedFields, candidateResponseOnCycle, tidyCtc } from '@/lib/ctcNegotiation';

export const runtime = 'nodejs';

// Order: AVP → candidate (accepts the proposed CTC) → Business Head
type Approver = 'avp' | 'candidate' | 'bh';
const LABEL: Record<Approver, string> = { avp: 'AVP', candidate: 'Candidate', bh: 'Business Head' };

async function loadToken(token: string) {
  if (!token || token.length < 20) return null;
  const snap = await adminDb.collection('offer_approval_tokens').doc(token).get();
  return snap.exists ? (snap.data() as { candidateId: string; approver: Approver }) : null;
}

// ── GET: info for the landing page (does NOT record anything, so mail-scanner prefetch is harmless) ──
export async function GET(req: NextRequest) {
  const t = await loadToken(req.nextUrl.searchParams.get('token') || '');
  if (!t) return NextResponse.json({ error: 'This link is invalid.' }, { status: 404 });

  const c: any = (await adminDb.collection('candidates').doc(t.candidateId).get()).data();
  const oa = c?.offerApproval;
  if (!oa || !oa.status || !oa[t.approver]) {
    return NextResponse.json({ error: 'This approval request is incomplete. Please ask HR to resend it.' }, { status: 404 });
  }

  return NextResponse.json({
    candidateName: c.candidateName || '',
    designation: c.candidateDesignation || '',
    approverName: oa[t.approver]?.name || '',
    approverRole: LABEL[t.approver],
    myDecision: oa[t.approver]?.decision || null,
    overall: oa.status,
    // Only the candidate sees the CTC on the page (approvers get it in their email)
    ...(t.approver === 'candidate' ? {
      isCandidate: true, ctc: oa.candidate?.proposedCtc || '',
      fixed: oa.candidate?.fixed || '', variable: oa.candidate?.variable || '', otherBenefits: oa.candidate?.otherBenefits || '',
    } : {}),
  });
}

// ── POST: record the decision ──
export async function POST(req: NextRequest) {
  const { token, decision, reason } = await req.json().catch(() => ({} as any));
  if (decision !== 'approve' && decision !== 'reject') {
    return NextResponse.json({ error: 'Invalid decision.' }, { status: 400 });
  }
  if (decision === 'reject' && !String(reason || '').trim()) {
    return NextResponse.json({ error: 'Please provide a reason for rejection.' }, { status: 400 });
  }

  const t = await loadToken(token);
  if (!t) return NextResponse.json({ error: 'This link is invalid.' }, { status: 404 });

  const ref = adminDb.collection('candidates').doc(t.candidateId);
  const tokenRef = adminDb.collection('offer_approval_tokens').doc(token);

  let blocked = '';
  let overall = 'Pending';
  let cand: any = null;

  try {
    await adminDb.runTransaction(async tx => {
      const snap = await tx.get(ref);
      // HR may have resent the request (new link, possibly new CTC) since this page was opened
      if (!(await tx.get(tokenRef)).exists) { blocked = 'This link has been replaced by a newer one. Please use the latest email.'; return; }
      const c: any = snap.data();
      const oa = c?.offerApproval;
      if (!oa) { blocked = 'This request no longer exists.'; return; }
      if (oa[t.approver]?.decision) { blocked = `You have already responded (${oa[t.approver].decision}).`; return; }
      if (oa.status !== 'Pending') { blocked = `This request has already been ${String(oa.status).toLowerCase()}.`; return; }
      // Sequential flow (requests that have a `stage`): the Business Head can only decide after the AVP approved
      if (oa.stage && t.approver === 'bh' && oa.avp?.decision !== 'Approved') { blocked = 'The AVP has not approved this offer yet.'; return; }

      const now = Timestamp.now();
      const cleanReason = String(reason || '').trim();
      const upd: Record<string, any> = {
        [`offerApproval.${t.approver}.decision`]: decision === 'approve' ? 'Approved' : 'Rejected',
        [`offerApproval.${t.approver}.decidedAt`]: now,
        [`offerApproval.${t.approver}.reason`]: cleanReason,
        lastUpdated: now,
      };

      if (decision === 'reject') {
        // ANY single rejection → candidate is rejected immediately.
        // AVP / candidate rejections can be reopened by HR with Resend, which restores prevFinalStatus.
        overall = 'Rejected';
        upd['offerApproval.status'] = 'Rejected';
        upd['offerApproval.prevFinalStatus'] = c.finalStatus || null;
        upd.finalStatus = 'Rejected';
        upd.rejectionDate = now;
        upd.offerStatus = 'Locked';
        upd.offerApprovalFeedback = `Rejected by ${LABEL[t.approver]} (${oa[t.approver].name}): ${cleanReason}`;
      } else if (t.approver === 'candidate') {
        // Candidate accepted the CTC → HR must now enter the Business Head details.
        Object.assign(upd, acceptedFields(c, oa.candidate.proposedCtc));
      } else if (oa[t.approver === 'avp' ? 'bh' : 'avp']?.decision === 'Approved') {
        // All approvals are in → unlock the offer stage
        overall = 'Approved';
        upd['offerApproval.status'] = 'Approved';
        upd.offerStatus = 'Pending';
      } else if (t.approver === 'avp' && oa.stage) {
        // AVP approved → HR must now send the proposed CTC to the candidate
        upd['offerApproval.stage'] = 'awaiting-candidate';
        upd['offerApproval.originalCtc'] = tidyCtc(oa.form?.proposedCtc);
        upd['offerApproval.approvedCtc'] = tidyCtc(oa.form?.proposedCtc);
      }
      if (t.approver === 'candidate') {
        Object.assign(upd, candidateResponseOnCycle(c, decision === 'approve' ? 'Accepted' : 'Declined', cleanReason, now));
      }
      tx.update(ref, upd);
      cand = c;
    });
  } catch (err) {
    console.error('[offer-approval/decide] transaction failed:', err);
    return NextResponse.json({ error: 'Could not record your response. Please try again.' }, { status: 500 });
  }

  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

  const approverName = cand?.offerApproval?.[t.approver]?.name || LABEL[t.approver];
  const decisionWord = decision === 'approve' ? 'Approved' : 'Rejected';

  // Audit trail (best effort)
  try {
    await adminDb.collection('candidate_history').add({
      candidateId: t.candidateId,
      stage: 'Offer Approval',
      action: decision === 'approve' ? 'offer-approval-approve' : 'offer-approval-reject',
      status: decisionWord,
      feedback: String(reason || '').trim(),
      schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
      updatedBy: `approver:${t.approver}`,
      updatedByName: `${approverName} (${LABEL[t.approver]})`,
      updatedByRole: t.approver === 'candidate' ? 'candidate' : 'approver',
      updatedAt: Timestamp.now(),
    });
  } catch (e) { console.error('[offer-approval/decide] history write failed', e); }

  // Notify HR (best effort)
  try {
    const hrTo = cand?.offerApproval?.sentByEmail;
    if (hrTo) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
      const m = (process.env.SMTP_FROM || process.env.SMTP_USER || '').match(/<([^>]+)>/);
      const fromAddress = (m ? m[1] : process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();

      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
      const headline =
        overall === 'Approved' ? 'All approvals are in — the Offer Stage is now unlocked.'
          : overall === 'Rejected' ? (t.approver === 'bh'
            ? 'The candidate has been marked as Rejected.'
            : `The candidate has been marked as Rejected. To revise and try again, open the Offer Stage and choose ${t.approver === 'candidate' ? 'Request for Negotiation or ' : ''}Resend.\n${appUrl}/candidates/${t.candidateId}`)
            : t.approver === 'candidate'
              ? `Accepted CTC: ${cand?.offerApproval?.candidate?.proposedCtc || '—'}\nNext step: open the candidate in SmartHire and enter the Business Head details to send the approval request.\n${appUrl}/candidates/${t.candidateId}`
              : t.approver === 'avp' && cand?.offerApproval?.stage
                ? `Next step: open the candidate in SmartHire, enter the proposed CTC and send it to the candidate.\n${appUrl}/candidates/${t.candidateId}`
                : 'Waiting for the other approver.';
      const body =
        `${approverName} (${LABEL[t.approver]}) has ${decisionWord.toUpperCase()} the offer for ${cand?.candidateName || 'the candidate'}.` +
        (decision === 'reject' ? `\n\nReason: ${String(reason).trim()}` : '') +
        `\n\n${headline}\n\n— SmartHire`;

      await transporter.sendMail({
        from: { name: 'SmartHire (HR)', address: fromAddress },
        to: hrTo,
        subject: `Offer ${decisionWord} by ${LABEL[t.approver]} – ${cand?.candidateName || ''}`,
        text: body,
      });
    }
  } catch (e) { console.error('[offer-approval/decide] HR notify failed', e); }

  return NextResponse.json({ ok: true, decision: decisionWord, overall, approver: t.approver });
}