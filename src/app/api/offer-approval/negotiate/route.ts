import { NextRequest, NextResponse } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebaseAdmin';
import { EMAIL_RE, newApprovalToken, sendNegotiationRequestEmail } from '@/lib/offerApprovalEmail';
import { formatLpa, parseLpa } from '@/lib/offerCtc';
import {
  FlowError, addHistory, appBaseUrl, approvedCtcOf, assertCandidateStep, candidateResponseOnCycle, originalCtcOf, reopenFields, requireHr, text,
} from '@/lib/ctcNegotiation';
import { flowErrorResponse } from '@/lib/flowResponse';

export const runtime = 'nodejs';

/*
 * HR asks the AVP to reconsider the approved CTC.
 * POST { candidateId, expectedCtc, reason, hrComments, supportingComments? }  → starts a new negotiation cycle
 * POST { candidateId, resend: true }                                         → new AVP link for the pending cycle
 * The request always goes to the AVP who approved the offer; HR cannot choose someone else here.
 */
export async function POST(req: NextRequest) {
  try {
    const hr = await requireHr(req);
    const b = await req.json().catch(() => ({} as any));
    const candidateId = text(b.candidateId, 200);
    if (!candidateId) throw new FlowError(400, 'Missing candidateId.');
    const resend = b.resend === true;
    const expected = parseLpa(b.expectedCtc);
    const reason = text(b.reason), hrComments = text(b.hrComments), supportingComments = text(b.supportingComments);
    if (!resend) {
      if (expected === null) throw new FlowError(400, 'Enter a valid expected CTC in LPA, e.g. 9.');
      if (!reason) throw new FlowError(400, 'Negotiation reason is required.');
      if (!hrComments) throw new FlowError(400, 'HR comments are required.');
    }

    const ref = adminDb.collection('candidates').doc(candidateId);
    const tokens = adminDb.collection('offer_approval_tokens');
    const token = newApprovalToken();
    // Earlier AVP links and the candidate's link to the old CTC stop working
    const oldTokens = await tokens.where('candidateId', '==', candidateId).get();
    let cand: any = null;
    let rec: any = null;

    await adminDb.runTransaction(async (tx: any) => {
      const c: any = (await tx.get(ref)).data();
      if (!c) throw new FlowError(404, 'Candidate not found.');
      const oa = c.offerApproval;
      const list: any[] = c.ctcNegotiations || [];
      const now = Timestamp.now();
      const upd: Record<string, any> = { lastUpdated: now };

      if (resend) {
        rec = list[list.length - 1];
        if (oa?.stage !== 'negotiation' || !rec || rec.avpDecision) throw new FlowError(409, 'There is no negotiation waiting for the AVP.');
      } else {
        assertCandidateStep(oa);
        if (!EMAIL_RE.test(oa.avp.email || '')) throw new FlowError(409, 'The approval request has no valid AVP email.');
        const current = approvedCtcOf(oa);
        const cur = parseLpa(current);
        if (cur !== null && expected! <= cur) throw new FlowError(400, `The expected CTC must be higher than the approved CTC (${current}).`);
        rec = {
          cycle: list.length + 1,
          originalApprovedCtc: originalCtcOf(oa), previousApprovedCtc: current, candidateExpectedCtc: formatLpa(expected!),
          revisedCtc: null, finalApprovedCtc: null,
          reason, hrComments, supportingComments,
          requestedBy: { uid: hr.uid, name: hr.name, email: hr.email }, requestedAt: now,
          avp: { name: oa.avp.name || 'AVP', email: oa.avp.email }, avpDecision: null, avpComments: '', decidedAt: null,
          candidateResponse: null,
        };
        const closed = candidateResponseOnCycle(c, 'Requested Negotiation', reason, now).ctcNegotiations || list;
        Object.assign(upd, {
          ctcNegotiations: [...closed, rec],
          'offerApproval.status': 'Pending',
          'offerApproval.stage': 'negotiation',
          'offerApproval.originalCtc': rec.originalApprovedCtc,
          'offerApproval.approvedCtc': current,
          'offerApproval.candidate': null,       // the answer to the old CTC stays in candidate_history
          ...reopenFields(oa),
        });
      }
      oldTokens.docs.forEach((d: any) => tx.delete(d.ref));
      tx.set(tokens.doc(token), { candidateId, approver: 'avp', kind: 'negotiation', cycle: rec.cycle, createdAt: now });
      tx.update(ref, upd);
      cand = c;
    });

    await addHistory(candidateId, resend ? 'ctc-negotiation-resent' : 'ctc-negotiation-requested', resend ? 'Negotiation Resent to AVP' : 'Negotiation Requested',
      `Cycle ${rec.cycle}: approved ${rec.previousApprovedCtc}, expected ${rec.candidateExpectedCtc}. ${rec.reason}`, { id: hr.uid, name: hr.name, role: 'hr' });

    try {
      const baseUrl = appBaseUrl(req);
      await sendNegotiationRequestEmail({
        candidateName: cand.candidateName || '', designation: cand.offerApproval?.form?.designation || cand.candidateDesignation || '',
        record: rec, link: `${baseUrl}/offer-approval/negotiation/${token}`, replyTo: hr.email,
      });
    } catch (err) {
      console.error('[offer-approval/negotiate] SMTP send failed:', err);
      return NextResponse.json({ error: 'Negotiation saved, but the email to the AVP could not be sent. Please click Resend to AVP.' }, { status: 502 });
    }
    return NextResponse.json({ ok: true, cycle: rec.cycle });
  } catch (err) { return flowErrorResponse('offer-approval/negotiate', err); }
}
