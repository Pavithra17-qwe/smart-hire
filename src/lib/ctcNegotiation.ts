// src/lib/ctcNegotiation.ts
// CTC negotiation rules shared by the offer-approval API routes. Server-only (uses firebase-admin).
//
// Data on the candidate doc:
//   offerApproval.originalCtc  – CTC from the AVP's first approval, never changed afterwards
//   offerApproval.approvedCtc  – CTC currently approved by the AVP (changes only through decideNegotiation)
//   ctcNegotiations[]          – one record per negotiation cycle. Records are only added; a record's empty
//                                AVP / candidate fields are filled once and closed cycles are never edited.
import { NextRequest } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { formatLpa, parseLpa } from '@/lib/offerCtc';
import { sendNegotiationDecisionEmail } from '@/lib/offerApprovalEmail';

export type AvpDecision = 'approve' | 'reject' | 'alternative';
export const DECISION_LABEL: Record<AvpDecision, string> = {
  approve: 'Revised CTC Approved', reject: 'Negotiation Rejected', alternative: 'Alternative CTC Proposed',
};

/** An error whose message is safe to show to the user. */
export class FlowError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const text = (v: unknown, max = 2000) => String(v ?? '').trim().slice(0, max);
export const appBaseUrl = (req: NextRequest) => (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
export const tidyCtc = (v: unknown) => { const n = parseLpa(v); return n === null ? text(v, 60) : formatLpa(n); };

/** CTC currently approved by the AVP. Falls back to the request form for approvals made before negotiation existed. */
export const approvedCtcOf = (oa: any): string => tidyCtc(oa?.approvedCtc || oa?.form?.avpApprovedCtc || oa?.form?.proposedCtc);
export const originalCtcOf = (oa: any): string => tidyCtc(oa?.originalCtc) || approvedCtcOf(oa);

export async function signedInUser(req: NextRequest) {
  const idToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!idToken) throw new FlowError(401, 'Unauthorized');
  let decoded: any;
  try { decoded = await adminAuth.verifyIdToken(idToken); } catch { throw new FlowError(401, 'Unauthorized'); }
  const data: any = (await adminDb.collection('users').doc(decoded.uid).get()).data();
  if (!data) throw new FlowError(403, 'Your account is not set up in SmartHire.');
  const email = String(decoded.email || '');
  return { uid: decoded.uid as string, email, role: String(data.role || ''), name: String(data.displayName || data.name || email) };
}

export async function requireHr(req: NextRequest) {
  const u = await signedInUser(req);
  if (u.role !== 'hr') throw new FlowError(403, 'Only HR can do this.');
  return u;
}

/** The AVP is identified by the email on the approval request. HR and agency logins can never act as the AVP. */
export async function requireApproverLogin(req: NextRequest) {
  const u = await signedInUser(req);
  if (!u.email || ['hr', 'agency'].includes(u.role.toLowerCase())) throw new FlowError(403, 'Only the AVP can view or decide CTC negotiations.');
  return u;
}
export const isAvpOf = (oa: any, email: string) =>
  !!email && String(oa?.avp?.email || '').trim().toLowerCase() === email.trim().toLowerCase();

/** Throws unless the candidate is at the "AVP approved, candidate has not accepted yet" point. */
export function assertCandidateStep(oa: any) {
  if (!oa) throw new FlowError(409, 'No approval request exists for this candidate.');
  if (oa.avp?.decision !== 'Approved') throw new FlowError(409, 'The AVP has not approved this offer yet.');
  if (oa.bh?.email) throw new FlowError(409, 'This request has already been sent to the Business Head.');
  if (oa.candidate?.decision === 'Approved') throw new FlowError(409, 'The candidate has already accepted the CTC.');
  if (oa.stage === 'negotiation') throw new FlowError(409, 'A CTC negotiation is waiting for the AVP.');
}

/** Clears the "Rejected" state when HR reopens a declined offer. */
export const reopenFields = (oa: any): Record<string, any> => oa?.status === 'Rejected' ? {
  finalStatus: oa.prevFinalStatus || 'In Progress',
  rejectionDate: FieldValue.delete(),
  offerApprovalFeedback: FieldValue.delete(),
} : {};

/** Notes the candidate's answer on the latest negotiation cycle (once). */
export function candidateResponseOnCycle(c: any, response: 'Accepted' | 'Declined' | 'Requested Negotiation', reason: string, now: Timestamp): Record<string, any> {
  const list: any[] = c.ctcNegotiations || [];
  const last = list[list.length - 1];
  if (!last?.avpDecision || last.candidateResponse) return {};
  return { ctcNegotiations: [...list.slice(0, -1), { ...last, candidateResponse: response, candidateResponseReason: reason, candidateRespondedAt: now }] };
}

/** Candidate accepted: next step is the Business Head, with the accepted CTC on the request and the offer letter form. */
export function acceptedFields(c: any, acceptedCtc: string): Record<string, any> {
  const oa = c.offerApproval;
  const approved = approvedCtcOf(oa), original = originalCtcOf(oa);
  const upd: Record<string, any> = { 'offerApproval.stage': 'awaiting-bh' };
  if (parseLpa(oa.form?.proposedCtc) !== parseLpa(acceptedCtc)) {
    for (const f of ['offerApproval.form', 'offerApprovalForm']) {
      upd[`${f}.proposedCtc`] = acceptedCtc;
      // the old fixed / variable split no longer adds up to the new CTC
      upd[`${f}.fixed`] = '';
      upd[`${f}.variable`] = '';
      if (parseLpa(approved) !== parseLpa(acceptedCtc)) upd[`${f}.avpApprovedCtc`] = approved;
      if (parseLpa(original) !== parseLpa(approved)) upd[`${f}.originalCtc`] = original;
    }
  }
  // The salary split HR sent with the accepted CTC goes to the Business Head email and the offer letter form
  const sent = oa.candidate;
  if (sent?.fixed !== undefined) {
    for (const f of ['offerApproval.form', 'offerApprovalForm']) {
      upd[`${f}.fixed`] = sent.fixed || '';
      upd[`${f}.variable`] = sent.variable || '';
      upd[`${f}.otherBenefits`] = sent.otherBenefits || '';
    }
  }
  return upd;
}

export async function addHistory(candidateId: string, action: string, status: string, feedback: string, by: { id: string; name: string; role: string }) {
  try {
    await adminDb.collection('candidate_history').add({
      candidateId, stage: 'Offer Approval', action, status, feedback,
      schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
      updatedBy: by.id, updatedByName: by.name, updatedByRole: by.role, updatedAt: Timestamp.now(),
    });
  } catch (e) { console.error('[offer-approval] history write failed', e); }
}

const ms = (t: any): number => (t?.toMillis ? t.toMillis() : t?.seconds ? t.seconds * 1000 : t?._seconds ? t._seconds * 1000 : 0);

/** What the AVP sees, on the email link and on the AVP approvals page. */
export function avpView(candidateId: string, c: any) {
  const list: any[] = c.ctcNegotiations || [];
  return {
    candidateId,
    candidateName: c.candidateName || '',
    designation: c.offerApproval?.form?.designation || c.candidateDesignation || '',
    cycles: list.map(r => ({
      cycle: r.cycle, originalApprovedCtc: r.originalApprovedCtc, previousApprovedCtc: r.previousApprovedCtc,
      candidateExpectedCtc: r.candidateExpectedCtc, revisedCtc: r.revisedCtc, finalApprovedCtc: r.finalApprovedCtc,
      reason: r.reason, hrComments: r.hrComments, supportingComments: r.supportingComments,
      avpDecision: r.avpDecision, avpComments: r.avpComments, requestedByName: r.requestedBy?.name || '',
      requestedAt: ms(r.requestedAt), decidedAt: ms(r.decidedAt),
    })),
  };
}

/** Records the AVP's decision on the pending cycle. The only place where an approved CTC can change after the first approval. */
export async function decideNegotiation(o: {
  candidateId: string; cycle: number; decision: AvpDecision; alternativeCtc?: unknown; comments?: unknown;
  via: 'email' | 'dashboard'; token?: string; login?: { uid: string; email: string }; baseUrl: string;
}) {
  const comments = text(o.comments);
  if (!['approve', 'reject', 'alternative'].includes(o.decision)) throw new FlowError(400, 'Invalid decision.');
  if (o.decision === 'reject' && !comments) throw new FlowError(400, 'Please add comments for the rejection.');
  const ref = adminDb.collection('candidates').doc(o.candidateId);
  let rec: any = null;
  let cand: any = null;

  await adminDb.runTransaction(async (tx: any) => {
    const c: any = (await tx.get(ref)).data();
    if (o.token && !(await tx.get(adminDb.collection('offer_approval_tokens').doc(o.token))).exists) {
      throw new FlowError(409, 'This link has been replaced by a newer one. Please use the latest email.');
    }
    const oa = c?.offerApproval;
    if (!oa) throw new FlowError(404, 'This request no longer exists.');
    if (o.login && !isAvpOf(oa, o.login.email)) throw new FlowError(403, 'This request is assigned to a different AVP.');
    const list: any[] = c.ctcNegotiations || [];
    const cur = list[list.length - 1];
    if (!cur || cur.cycle !== o.cycle || cur.avpDecision || oa.stage !== 'negotiation') throw new FlowError(409, 'This negotiation has already been decided.');

    const approved = parseLpa(cur.previousApprovedCtc), expected = parseLpa(cur.candidateExpectedCtc)!;
    let revised: string | null = null;
    if (o.decision === 'approve') revised = cur.candidateExpectedCtc;
    if (o.decision === 'alternative') {
      const alt = parseLpa(o.alternativeCtc);
      if (alt === null) throw new FlowError(400, 'Enter a valid alternative CTC in LPA, e.g. 8.5.');
      if ((approved !== null && alt <= approved) || alt >= expected) {
        throw new FlowError(400, `The alternative must be more than ${cur.previousApprovedCtc} and less than ${cur.candidateExpectedCtc}.`);
      }
      revised = formatLpa(alt);
    }

    const now = Timestamp.now();
    rec = {
      ...cur,
      avpDecision: DECISION_LABEL[o.decision], avpComments: comments, revisedCtc: revised,
      finalApprovedCtc: revised || cur.previousApprovedCtc, decidedAt: now, decidedVia: o.via,
      ...(o.login ? { decidedByUid: o.login.uid } : {}),
    };
    cand = c;
    tx.update(ref, {
      ctcNegotiations: [...list.slice(0, -1), rec],
      'offerApproval.stage': 'awaiting-candidate',
      'offerApproval.originalCtc': cur.originalApprovedCtc,
      'offerApproval.approvedCtc': rec.finalApprovedCtc,
      lastUpdated: now,
    });
  });

  await addHistory(o.candidateId, `ctc-negotiation-${o.decision}`, DECISION_LABEL[o.decision],
    `Cycle ${rec.cycle}: approved CTC ${rec.previousApprovedCtc} → ${rec.finalApprovedCtc}${comments ? `. ${comments}` : ''}`,
    { id: o.login?.uid || 'approver:avp', name: `${rec.avp.name} (AVP)`, role: 'approver' });

  // Notify the HR user who raised it (best effort)
  try {
    const to = rec.requestedBy?.email || cand.offerApproval.sentByEmail;
    if (to) await sendNegotiationDecisionEmail({ to, candidateName: cand.candidateName || '', record: rec, link: `${o.baseUrl}/candidates/${o.candidateId}` });
  } catch (e) { console.error('[ctc-negotiation] HR notify failed', e); }

  return { decision: rec.avpDecision as string, finalApprovedCtc: rec.finalApprovedCtc as string };
}