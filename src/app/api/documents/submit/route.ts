import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, adminBucket } from '@/lib/firebaseAdmin';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { b2Client, B2_BUCKET } from '@/lib/b2';
import { MAX_DOC_BYTES, ALLOWED_DOC_TYPES } from '@/lib/documentRequirements';
import { getSessionByToken, sessionState } from '@/lib/documentSession';
import { DOCUMENT_REQUIREMENTS } from '@/lib/documentRequirements';
import { sendInterviewEmail } from '@/ai/flows/send-interview-email-flow';

export const runtime = 'nodejs';

const REQUIRED_FIELDS: Record<string, string[]> = {
  personal:  ['fullName', 'dob', 'phone', 'email', 'gender', 'nationality'],
  education: ['tenthBoard', 'tenthYear', 'tenthPct', 'twelfthBoard', 'twelfthYear', 'twelfthPct', 'gradUniv', 'gradYear', 'gradPct'],
  bank:      ['holderName', 'accountNumber', 'ifsc', 'bankName', 'branchName'],
  address:   ['currentAddress', 'permanentAddress', 'city', 'state', 'pin'],
};

export async function POST(req: NextRequest) {
  try {
    const { token, details, documents } = await req.json();

    const s = await getSessionByToken(token);
    if (!s || sessionState(s.data) !== 'valid')
      return NextResponse.json({ error: 'This link is invalid or has expired.' }, { status: 403 });

    // ── Validate details ──
    for (const [section, fields] of Object.entries(REQUIRED_FIELDS)) {
      for (const f of fields) {
        if (!String(details?.[section]?.[f] ?? '').trim())
          return NextResponse.json({ error: `Missing field: ${section}.${f}` }, { status: 400 });
      }
    }
    if (!/^[6-9]\d{9}$/.test(details.personal.phone))
      return NextResponse.json({ error: 'Invalid phone number.' }, { status: 400 });
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(details.bank.ifsc))
      return NextResponse.json({ error: 'Invalid IFSC code.' }, { status: 400 });

    // ── Validate documents (path ownership + file really exists) ──
    const prefix = `candidate_documents/${s.id}/`;
    const docList: any[] = [];
    for (const req_ of DOCUMENT_REQUIREMENTS) {
      const d = documents?.[req_.key];
      if (!d) {
        if (req_.required) return NextResponse.json({ error: `Missing document: ${req_.label}` }, { status: 400 });
        continue;
      }
      if (typeof d.path !== 'string' || !d.path.startsWith(prefix))
        return NextResponse.json({ error: `Invalid file for ${req_.label}` }, { status: 400 });
      let fileInfo;

try {
  fileInfo = await b2Client.send(
    new HeadObjectCommand({
      Bucket: B2_BUCKET,
      Key: d.path,
    })
  );
} catch (err: any) {
  if (
    err?.name === 'NotFound' ||
    err?.name === 'NoSuchKey' ||
    err?.$metadata?.httpStatusCode === 404
  ) {
    return NextResponse.json(
      {
        error: `${req_.label} was not uploaded correctly. Please re-upload it.`,
      },
      { status: 400 }
    );
  }

  throw err;
}

const actualSize = Number(fileInfo.ContentLength || 0);
const actualContentType = fileInfo.ContentType || '';

if (
  actualSize <= 0 ||
  actualSize > MAX_DOC_BYTES ||
  !ALLOWED_DOC_TYPES.includes(actualContentType)
) {
  return NextResponse.json(
    { error: `Invalid file for ${req_.label}. Please re-upload it.` },
    { status: 400 }
  );
}
      docList.push({
        key: req_.key, type: req_.label, name: String(d.name || ''), path: d.path,
        size: actualSize,
contentType: actualContentType,
        uploadedAt: Date.now(), uploadedByName: s.data.candidateName || 'Candidate',
      });
    }

    // ── Save ──
    await s.ref.update({
      documentStatus: 'Uploaded',
      documents: docList,
      documentNotes: 'Submitted by the candidate via the secure document link.',
      candidateDocDetails: details,
      documentSubmittedAt: FieldValue.serverTimestamp(),
      lastUpdated: FieldValue.serverTimestamp(),
    });

    await adminDb.collection('candidate_history').add({
      candidateId: s.id, stage: 'Document Stage', action: 'upload', status: 'Uploaded',
      feedback: '', schedulingNotes: '', scheduledDate: null, timeSlot: null,
      panelUid: null, panelName: null, updatedBy: 'candidate',
      updatedByName: s.data.candidateName || 'Candidate', updatedByRole: 'candidate',
      updatedAt: FieldValue.serverTimestamp(),
    });

    // ── Notify HR + uploader ──
    const recipients = Array.from(new Set(
      [s.data.documentRequestedByEmail, s.data.createdByEmail, s.data.hrInterviewerEmail]
        .map((e: any) => (typeof e === 'string' ? e.trim().toLowerCase() : ''))
        .filter((e: string) => e.includes('@'))
    ));
    for (const to of recipients) {
      await sendInterviewEmail({
        candidateName:   s.data.candidateName || 'Candidate',
        candidateEmail:  to, // recipient
        jobRole:         s.data.candidateDesignation || 'Not specified',
        experience:      String(s.data.experience || ''),
        location:        String(s.data.location || ''),
        interviewerName: s.data.candidateName || 'Candidate',
        stage:           'Document Verification',
        senderRole:      'system',
        emailType:       'documents_submitted',
        candidateId:     s.id,
        threadMessageId: s.data.emailThreadMessageId || '',
      }).catch(err => console.error('[documents/submit] email failed for', to, err));
    }

    return NextResponse.json({ success: true });
  } catch (e: any) {
    console.error('[documents/submit]', e);
    return NextResponse.json({ error: 'Submission failed. Please try again.' }, { status: 500 });
  }
}