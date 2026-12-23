import { NextRequest, NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebaseAdmin';
import {
  FlowError, acceptedFields, addHistory, approvedCtcOf, assertCandidateStep, candidateResponseOnCycle, requireHr, text,
} from '@/lib/ctcNegotiation';
import { flowErrorResponse } from '@/lib/flowResponse';

export const runtime = 'nodejs';

/*
 * HR records the answer the candidate gave outside the email link (phone, WhatsApp, in person).
 * POST { candidateId, response: 'accepted' | 'declined', reason? }
 * "Request for Negotiation" goes through /api/offer-approval/negotiate.
 */
export async function POST(req: NextRequest) {
  try {
    const hr = await requireHr(req);
    const b = await req.json().catch(() => ({} as any));
    const candidateId = text(b.candidateId, 200);
    const reason = text(b.reason);
    if (!candidateId) throw new FlowError(400, 'Missing candidateId.');
    if (b.response !== 'accepted' && b.response !== 'declined') throw new FlowError(400, 'Invalid response.');
    const accepted = b.response === 'accepted';
    if (!accepted && !reason) throw new FlowError(400, 'Please enter the reason the candidate declined.');

    const ref = adminDb.collection('candidates').doc(candidateId);
    let ctc = '';
    await adminDb.runTransaction(async (tx: any) => {
      const c: any = (await tx.get(ref)).data();
      const oa = c?.offerApproval;
      assertCandidateStep(oa);
      if (oa.candidate?.decision) throw new FlowError(409, 'The candidate has already declined. Use Resend or Request for Negotiation to reopen the offer.');
      ctc = oa.candidate?.proposedCtc || approvedCtcOf(oa); // the CTC is never taken from the browser
      const now = Timestamp.now();
      tx.update(ref, {
        'offerApproval.candidate': {
          name: c.candidateName || '', email: c.candidateEmail || '', proposedCtc: ctc, sentAt: null, ...(oa.candidate || {}),
          decision: accepted ? 'Approved' : 'Rejected', decidedAt: now, reason, recordedByName: hr.name, recordedByEmail: hr.email,
        },
        ...candidateResponseOnCycle(c, accepted ? 'Accepted' : 'Declined', reason, now),
        ...(accepted ? acceptedFields(c, ctc) : {
          'offerApproval.status': 'Rejected',
          'offerApproval.prevFinalStatus': c.finalStatus || null,
          finalStatus: 'Rejected', rejectionDate: now, offerStatus: 'Locked',
          offerApprovalFeedback: `Offer declined by candidate: ${reason}`,
        }),
        lastUpdated: now,
      });
    });
    await addHistory(candidateId, accepted ? 'candidate-ctc-accepted' : 'candidate-ctc-declined', accepted ? 'CTC Accepted' : 'Offer Declined',
      `CTC: ${ctc}${reason ? `. ${reason}` : ''} (recorded by HR)`, { id: hr.uid, name: hr.name, role: 'hr' });
    return NextResponse.json({ ok: true });
  } catch (err) { return flowErrorResponse('offer-approval/candidate-response', err); }
}
