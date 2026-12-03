import { NextRequest, NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebaseAdmin';
import { requireStaff, HttpError, StaffUser } from '@/lib/requireStaff';
import { sendInterviewEmail } from '@/ai/flows/send-interview-email-flow';
import {
  BGC_CATEGORIES, BGC_STATUSES, RESUME_KEY, REVIEWABLE_DOC_STATUSES, REUPLOAD_ALLOWED_STATUS,
  computeBgcOverall, computeDocOverall, currentFiles, reviewOf,
} from '@/lib/docVerification';

export const runtime = 'nodejs';

const REUPLOAD_LINK_DAYS = 7;

/*
 * POST /api/doc-verification/action
 * Body: { candidateId, action, ... }
 *   approve-doc       { docKey, path }
 *   reject-doc        { docKey, path, reason, requestReupload?: boolean }
 *   request-reupload  {}                              → sends every rejected (not yet requested) file back to the candidate
 *   bgc-update        { category, status, remarks?, verificationDate? }
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff(req);
    const body = await req.json().catch(() => ({}));
    const candidateId = String(body.candidateId || '').trim();
    if (!candidateId) throw new HttpError(400, 'Missing candidate.');
    const ref = adminDb.collection('candidates').doc(candidateId);

    switch (body.action) {
      case 'approve-doc':
      case 'reject-doc': {
        const approve = body.action === 'approve-doc';
        const docKey = String(body.docKey || '');
        const path = String(body.path || '');
        const reason = String(body.reason || '').trim().slice(0, 1000);
        if (!approve && !reason) throw new HttpError(400, 'Please enter a rejection reason.');

        let docType = '';
        await adminDb.runTransaction(async tx => {
          const snap = await tx.get(ref);
          if (!snap.exists) throw new HttpError(404, 'Candidate not found.');
          const c: any = snap.data();

          if (docKey !== RESUME_KEY && !REVIEWABLE_DOC_STATUSES.includes(c.documentStatus)) {
            throw new HttpError(409, `Documents can't be reviewed while the document status is "${c.documentStatus || 'Locked'}".`);
          }
          const file = currentFiles(c).files.find(f => f.key === docKey && f.path === path);
          if (!file) throw new HttpError(409, 'This document has changed. Please refresh the page.');
          docType = file.type;

          const now = Timestamp.now();
          const entry = {
            status: approve ? 'Verified' : 'Rejected', path, reason: approve ? '' : reason,
            byName: actor.name, byUid: actor.uid, byEmail: actor.email, at: now, reuploadRequested: false,
          };
          const next = { ...c, docVerification: { ...(c.docVerification || {}), [docKey]: entry } };
          tx.update(ref, {
            [`docVerification.${docKey}`]: entry,
            docVerificationStatus: computeDocOverall(next).status,
            docVerificationUpdatedAt: now,
            lastUpdated: now,
          });
        });

        await logHistory(candidateId, actor, 'Document Verification', approve ? 'doc-approve' : 'doc-reject',
          approve ? 'Verified' : 'Rejected', approve ? `${docType} approved` : `${docType} rejected: ${reason}`);

        let reupload: { sentTo: string; count: number } | null = null;
        let warning = '';
        if (!approve && body.requestReupload && docKey !== RESUME_KEY) {
          // The rejection is already saved; a failed re-upload request is reported as a warning
          try { reupload = await requestReupload(req, ref, candidateId, actor); }
          catch (e: any) { if (e instanceof HttpError) warning = `Document rejected, but the re-upload request was not sent: ${e.message}`; else throw e; }
        }
        return NextResponse.json({ ok: true, reupload, warning });
      }

      case 'request-reupload': {
        const reupload = await requestReupload(req, ref, candidateId, actor);
        return NextResponse.json({ ok: true, reupload });
      }

      case 'bgc-update': {
        const category = String(body.category || '');
        const status = String(body.status || '') as any;
        const remarks = String(body.remarks || '').trim().slice(0, 2000);
        const date = String(body.verificationDate || '').trim();
        const label = BGC_CATEGORIES.find(k => k.key === category)?.label;
        if (!label) throw new HttpError(400, 'Unknown verification category.');
        if (!BGC_STATUSES.includes(status)) throw new HttpError(400, 'Invalid status.');
        if ((status === 'Failed' || status === 'On Hold') && !remarks) throw new HttpError(400, `Remarks are required when the status is "${status}".`);
        const today = new Date().toISOString().split('T')[0];
        if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today)) throw new HttpError(400, 'Verification date cannot be in the future.');

        await adminDb.runTransaction(async tx => {
          const snap = await tx.get(ref);
          if (!snap.exists) throw new HttpError(404, 'Candidate not found.');
          const c: any = snap.data();
          const now = Timestamp.now();
          const entry = {
            status, remarks,
            verifiedByName: actor.name, verifiedByUid: actor.uid, verifiedByEmail: actor.email,
            verificationDate: status === 'Not Started' ? '' : (date || today),
            updatedAt: now,
          };
          const next = { ...c, bgc: { ...(c.bgc || {}), [category]: entry } };
          tx.update(ref, {
            [`bgc.${category}`]: entry,
            bgcStatus: computeBgcOverall(next).status,
            bgcUpdatedAt: now,
            lastUpdated: now,
          });
        });

        await logHistory(candidateId, actor, 'Background Check', 'bgc-update', status, `${label}: ${status}${remarks ? ` — ${remarks}` : ''}`);
        return NextResponse.json({ ok: true });
      }

      default:
        throw new HttpError(400, 'Unknown action.');
    }
  } catch (e: any) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[doc-verification/action]', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}

/*
 * Sends every rejected (not yet requested) document back to the candidate using the EXISTING
 * secure-link flow (same fields the candidate page's "Request Re-upload" writes).
 *  - Approved / pending documents are kept in `documentsPrevious`, so the candidate's form is
 *    prefilled with them and only the rejected ones must be uploaded again.
 *  - Rejected versions are archived in `documentHistory`.
 */
async function requestReupload(req: NextRequest, ref: FirebaseFirestore.DocumentReference, candidateId: string, actor: StaffUser) {
  const token = globalThis.crypto.randomUUID();
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
  const url = `${baseUrl}/documents/${token}`;
  let reason = '';
  let count = 0;
  let cand: any = null;

  await adminDb.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpError(404, 'Candidate not found.');
    const c: any = snap.data();
    if (c.documentStatus !== REUPLOAD_ALLOWED_STATUS) {
      throw new HttpError(409, `A re-upload can only be requested while documents are awaiting review (current status: "${c.documentStatus || 'Locked'}").`);
    }

    const docs: any[] = Array.isArray(c.documents) ? c.documents : [];
    const rejected = docs.filter(d => {
      const r = reviewOf(c, d.key, d.path);
      return r.state === 'Rejected' && !r.review?.reuploadRequested;
    });
    if (!rejected.length) throw new HttpError(400, 'There are no rejected documents to request again.');

    const now = Timestamp.now();
    reason = rejected.map(d => `• ${d.type || d.key}: ${c.docVerification?.[d.key]?.reason || 'Please upload a clearer copy.'}`).join('\n');
    count = rejected.length;
    cand = c;

    const upd: Record<string, any> = {
      // ── existing secure-link fields (same as candidate page "request-reupload") ──
      documentStatus: 'Pending',
      documentUploadToken: token,
      documentUploadUrl: url,
      documentUploadSentAt: now,
      documentUploadExpiresAt: Timestamp.fromMillis(now.toMillis() + REUPLOAD_LINK_DAYS * 24 * 60 * 60 * 1000),
      documentRequestedByEmail: actor.email,
      documentRequestedByName: actor.name,
      documentsPrevious: docs.filter(d => !rejected.includes(d)),
      documents: [],
      documentReuploadReason: reason,
      // ── module fields ──
      documentHistory: FieldValue.arrayUnion(...rejected.map(d => ({
        ...d, status: 'Rejected', reason: c.docVerification?.[d.key]?.reason || '',
        reviewedByName: c.docVerification?.[d.key]?.byName || actor.name,
        reviewedAt: c.docVerification?.[d.key]?.at || now, archivedAt: now,
      }))),
      docVerificationStatus: 'Rejected',
      docVerificationUpdatedAt: now,
      lastUpdated: now,
    };
    for (const d of rejected) {
      upd[`docVerification.${d.key}.reuploadRequested`] = true;
      upd[`docVerification.${d.key}.reuploadRequestedAt`] = now;
    }
    tx.update(ref, upd);
  });

  await logHistory(candidateId, actor, 'Document Verification', 'request-reupload', 'Re-upload Requested', reason);

  const to = String(cand?.candidateEmail || '').trim();
  if (/^\S+@\S+\.\S+$/.test(to)) {
    await sendInterviewEmail({
      candidateName: cand.candidateName || 'Candidate',
      candidateEmail: to,
      jobRole: cand.candidateDesignation || 'Not specified',
      interviewerName: actor.name,
      interviewerEmail: actor.email,
      stage: 'Document Verification',
      senderRole: 'hr',
      emailType: 'document_reupload_request',
      interviewLink: url,
      interviewFeedback: reason,
      candidateId,
      threadMessageId: cand.emailThreadMessageId || '',
    }).catch(err => console.error('[doc-verification] re-upload email failed', err));
  } else {
    console.warn('[doc-verification] candidate has no valid email — re-upload link not emailed', candidateId);
  }
  return { sentTo: to, count };
}

async function logHistory(candidateId: string, actor: StaffUser, stage: string, action: string, status: string, feedback: string) {
  try {
    await adminDb.collection('candidate_history').add({
      candidateId, stage, action, status, feedback,
      schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
      updatedBy: actor.uid, updatedByName: actor.name, updatedByRole: actor.role,
      updatedAt: Timestamp.now(),
    });
  } catch (e) {
    console.error('[doc-verification] history write failed', e);
  }
}
