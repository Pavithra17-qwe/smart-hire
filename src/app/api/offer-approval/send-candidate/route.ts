// src/app/api/offer-approval/send-candidate/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';
import { EMAIL_RE, newApprovalToken, sendCandidateCtcEmail } from '@/lib/offerApprovalEmail';
import { formatLpa, parseLpa, splitError } from '@/lib/offerCtc';
import { approvedCtcOf, text, tidyCtc } from '@/lib/ctcNegotiation';
import { serverErrorResponse } from '@/lib/serverError';

export const runtime = 'nodejs';

/*
 * Step 2 of the sequential approval: after the AVP approves, HR sends the proposed CTC to the candidate.
 * POST { candidateId, proposedCtc, fixed?, variable?, otherBenefits?, replyTo? }
 * Can be called again until the candidate approves (including after a rejection, with a revised CTC) —
 * the previous candidate link stops working.
 */
export async function POST(req: NextRequest) {
    try { return await handlePost(req); }
    catch (err) { return serverErrorResponse('offer-approval/send-candidate', err); }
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
    if (userSnap.data()?.role !== 'hr') return NextResponse.json({ error: 'Only HR can send the proposed CTC.' }, { status: 403 });
    const actorName = userSnap.data()?.displayName || userSnap.data()?.name || hrEmail;

    const { candidateId, proposedCtc, fixed, variable, otherBenefits, replyTo } = await req.json().catch(() => ({} as any));
    if (!candidateId) return NextResponse.json({ error: 'Missing candidateId.' }, { status: 400 });
    const lpa = parseLpa(proposedCtc);
    if (lpa === null) return NextResponse.json({ error: 'Enter a valid proposed CTC in LPA, e.g. 12.5.' }, { status: 400 });
    const ctc = formatLpa(lpa);
    const badSplit = splitError(ctc, fixed, variable);
    if (badSplit) return NextResponse.json({ error: badSplit }, { status: 400 });
    const salary = { fixed: tidyCtc(fixed), variable: tidyCtc(variable), otherBenefits: text(otherBenefits, 300) };

    const ref = adminDb.collection('candidates').doc(candidateId);
    const token = newApprovalToken();
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
    let cand: any = null;
    let resend = false;

    try {
        // Old candidate links are revoked when a new one is issued
        const oldTokens = await adminDb.collection('offer_approval_tokens')
            .where('candidateId', '==', candidateId).where('approver', '==', 'candidate').get();

        await adminDb.runTransaction(async tx => {
            const c: any = (await tx.get(ref)).data();
            const oa = c?.offerApproval;
            if (!oa) throw new Error('409:No approval request exists for this candidate.');
            if (oa.avp?.decision !== 'Approved') throw new Error('409:The AVP has not approved this offer yet.');
            if (oa.candidate?.decision === 'Approved') throw new Error('409:The candidate has already approved the proposed CTC.');
            if (oa.bh?.email) throw new Error('409:This request has already been sent to the Business Head.');
            if (oa.stage === 'negotiation') throw new Error('409:A CTC negotiation is waiting for the AVP.');
            const approved = parseLpa(approvedCtcOf(oa));
            if (approved !== null && lpa > approved) throw new Error(`400:The AVP approved ${formatLpa(approved)}. Use Request for Negotiation to offer more.`);
            if (!EMAIL_RE.test(String(c.candidateEmail || '').trim())) throw new Error('400:The candidate has no valid email address.');
            cand = c;
            resend = !!oa.candidate;

            const now = Timestamp.now();
            oldTokens.docs.forEach(d => tx.delete(d.ref));
            tx.set(adminDb.collection('offer_approval_tokens').doc(token), { candidateId, approver: 'candidate', createdAt: now });
            tx.update(ref, {
                'offerApproval.status': 'Pending',
                'offerApproval.stage': 'candidate',
                'offerApproval.candidate': {
                    name: c.candidateName || '', email: c.candidateEmail.trim(), proposedCtc: ctc, ...salary,
                    decision: null, decidedAt: null, reason: '', sentAt: now, sentByEmail: hrEmail, sentByName: actorName,
                },
                // The candidate had rejected the previous CTC → reopen
                ...(oa.status === 'Rejected' ? {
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
        console.error('[offer-approval/send-candidate] Firestore write failed:', err);
        return NextResponse.json({ error: 'Could not save the proposed CTC.' }, { status: 500 });
    }

    // Audit trail (best effort)
    try {
        await adminDb.collection('candidate_history').add({
            candidateId, stage: 'Offer Approval', action: resend ? 'offer-approval-candidate-resent' : 'offer-approval-candidate-sent',
            status: 'Sent to Candidate', feedback: `Proposed CTC: ${ctc} | Fixed: ${salary.fixed || '—'} | Variable: ${salary.variable || '—'} | Other Benefits: ${salary.otherBenefits || '—'}`,
            schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
            updatedBy: uid, updatedByName: actorName, updatedByRole: 'hr', updatedAt: Timestamp.now(),
        });
    } catch (e) { console.error('[offer-approval/send-candidate] history write failed', e); }

    try {
        await sendCandidateCtcEmail({
            candidateName: cand.candidateName || '', candidateEmail: cand.candidateEmail.trim(),
            designation: cand.offerApproval?.form?.designation || cand.candidateDesignation || '',
            ctc, ...salary, token, baseUrl, replyTo: replyTo || hrEmail,
        });
        return NextResponse.json({ ok: true });
    } catch (err) {
        console.error('[offer-approval/send-candidate] SMTP send failed:', err);
        return NextResponse.json({ error: 'CTC saved, but the email could not be sent. Please click Resend.' }, { status: 502 });
    }
}