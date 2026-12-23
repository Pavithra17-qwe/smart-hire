import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, adminBucket } from '@/lib/firebaseAdmin';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { b2Client, B2_BUCKET } from '@/lib/b2';
import { getSessionByToken, sessionState } from '@/lib/documentSession';
import {
  DOCUMENT_REQUIREMENTS, MAX_DOC_BYTES, ALLOWED_DOC_TYPES, normalizeCompany, type EmploymentType,
} from '@/lib/documentRequirements';
import { sendInterviewEmail } from '@/ai/flows/send-interview-email-flow';

export const runtime = 'nodejs';

const REQUIRED_FIELDS: Record<string, string[]> = {
  personal: ['fullName', 'dob', 'phone', 'email', 'gender', 'nationality'],
  education: ['tenthBoard', 'tenthYear', 'tenthPct', 'twelfthBoard', 'twelfthYear', 'twelfthPct', 'gradUniv', 'gradYear', 'gradPct'],
  bank: ['holderName', 'accountNumber', 'ifsc', 'bankName', 'branchName'],
  address: ['currentAddress', 'permanentAddress', 'city', 'state', 'pin'],
};

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_B64 = 700_000;   // ~500 KB image; the page resizes photos to ~30–60 KB
const MAX_REFERENCES = 25;          // the form has no limit; this only guards against abuse
const MAX_FILES_PER_TYPE = 15;

export async function POST(req: NextRequest) {
  try {
    const { token, details, documents, photo } = await req.json();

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

    // ── Validate references (at least one; name + 10-digit phone each) ──
    const rawRefs = Array.isArray(details?.references) ? details.references : [];
    if (!rawRefs.length) return NextResponse.json({ error: 'Add at least one reference.' }, { status: 400 });
    if (rawRefs.length > MAX_REFERENCES) return NextResponse.json({ error: `You can add up to ${MAX_REFERENCES} references.` }, { status: 400 });
    const references = rawRefs.map((r: any) => ({
      name: String(r?.name ?? '').trim().slice(0, 100),
      phone: String(r?.phone ?? '').replace(/\D/g, ''),
    }));
    for (const [i, r] of references.entries()) {
      if (!r.name) return NextResponse.json({ error: `Reference ${i + 1}: name is required.` }, { status: 400 });
      if (!/^[6-9]\d{9}$/.test(r.phone)) return NextResponse.json({ error: `Reference ${i + 1}: invalid phone number.` }, { status: 400 });
    }

    // ── Validate photo (required only if the candidate has none on file) ──
    let photoUpdate: Record<string, any> = {};
    if (photo) {
      const type = String(photo.type || '');
      const data = String(photo.data || '');
      if (!PHOTO_TYPES.includes(type) || !data || data.length > MAX_PHOTO_B64 || !/^[A-Za-z0-9+/=]+$/.test(data))
        return NextResponse.json({ error: 'Invalid photo. Please upload a JPG, PNG or WEBP image.' }, { status: 400 });
      photoUpdate = { candidatePhoto: { name: String(photo.name || 'photo.jpg').slice(0, 100), type, data } };
    } else if (!s.data?.candidatePhoto?.data) {
      return NextResponse.json({ error: 'Please upload your photo.' }, { status: 400 });
    }

    // ── Employment type + companies (Experienced → one experience certificate per company) ──
    const employmentType: EmploymentType = details?.employment?.type === 'Experienced' ? 'Experienced' : 'Fresher';
    const isExperienced = employmentType === 'Experienced';
    const resumeCompanies: string[] = Array.isArray(s.data.resumeEmployers?.companies) ? s.data.resumeEmployers.companies : [];
    const companies: { id: string; name: string; fromResume: boolean }[] = isExperienced
      ? (Array.isArray(details?.employment?.companies) ? details.employment.companies : []).map((c: any) => ({
        id: String(c?.id ?? ''), name: String(c?.name ?? '').trim().slice(0, 100), fromResume: !!c?.fromResume,
      }))
      : [];
    if (isExperienced) {
      if (!companies.length) return NextResponse.json({ error: 'Add at least one company you have worked at.' }, { status: 400 });
      if (companies.length > MAX_FILES_PER_TYPE) return NextResponse.json({ error: 'Too many companies.' }, { status: 400 });
      for (const c of companies) {
        if (!/^[a-z0-9]{1,16}$/i.test(c.id)) return NextResponse.json({ error: 'Invalid company entry.' }, { status: 400 });
        if (!c.name) return NextResponse.json({ error: 'Enter the company name for each experience certificate.' }, { status: 400 });
      }
      // One certificate for every company on the resume (names can be corrected, so compare the count)
      if (companies.length < resumeCompanies.length)
        return NextResponse.json({ error: `Your resume lists ${resumeCompanies.length} companies. Please upload an experience certificate for each.` }, { status: 400 });
      if (new Set(companies.map(c => normalizeCompany(c.name))).size !== companies.length)
        return NextResponse.json({ error: 'The same company is listed twice.' }, { status: 400 });
    }

    // ── Validate documents (path ownership + file really exists) ──
    const prefix = `candidate_documents/${s.id}/`;
    const docList: any[] = [];
    const docs: Record<string, any> = documents && typeof documents === 'object' ? documents : {};

    const checkFile = async (d: any, label: string): Promise<{ size: number; contentType: string } | NextResponse> => {
      if (!d || typeof d.path !== 'string' || !d.path.startsWith(prefix))
        return NextResponse.json({ error: `Invalid file for ${label}` }, { status: 400 });
      let fileInfo;
      try {
        fileInfo = await b2Client.send(new HeadObjectCommand({ Bucket: B2_BUCKET, Key: d.path }));
      } catch (err: any) {
        if (err?.name === 'NotFound' || err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404)
          return NextResponse.json({ error: `${label} was not uploaded correctly. Please re-upload it.` }, { status: 400 });
        throw err;
      }
      const size = Number(fileInfo.ContentLength || 0);
      const contentType = fileInfo.ContentType || '';
      if (size <= 0 || size > MAX_DOC_BYTES || !ALLOWED_DOC_TYPES.includes(contentType))
        return NextResponse.json({ error: `Invalid file for ${label}. Please re-upload it.` }, { status: 400 });
      return { size, contentType };
    };

    const pushDoc = async (key: string, label: string, extra: Record<string, any> = {}) => {
      const d = docs[key];
      const info = await checkFile(d, label);
      if (info instanceof NextResponse) return info;
      docList.push({
        key, type: label, name: String(d.name || ''), path: d.path,
        size: info.size, contentType: info.contentType,
        uploadedAt: Date.now(), uploadedByName: s.data.candidateName || 'Candidate',
        ...extra,
      });
      return null;
    };

    for (const req_ of DOCUMENT_REQUIREMENTS) {
      if (req_.experiencedOnly && !isExperienced) continue;
      const required = req_.required || (isExperienced && !!req_.requiredForExperienced);

      // Experience certificates: exactly one per company the candidate listed
      if (req_.key === 'experience') {
        for (const c of companies) {
          const key = `experience__${c.id}`;
          const label = `${req_.label} – ${c.name}`;
          if (!docs[key]) return NextResponse.json({ error: `Missing document: ${label}` }, { status: 400 });
          const bad = await pushDoc(key, label, { company: c.name });
          if (bad) return bad;
        }
        continue;
      }

      // Other multi-file documents (e.g. offer letters): any number of "+" slots
      if (req_.multiple) {
        const keys = Object.keys(docs).filter(k => k === req_.key || k.startsWith(`${req_.key}__`)).slice(0, MAX_FILES_PER_TYPE);
        if (required && !keys.length) return NextResponse.json({ error: `Missing document: ${req_.label}` }, { status: 400 });
        for (const [i, key] of keys.entries()) {
          const bad = await pushDoc(key, keys.length > 1 ? `${req_.label} ${i + 1}` : req_.label);
          if (bad) return bad;
        }
        continue;
      }

      if (!docs[req_.key]) {
        if (required) return NextResponse.json({ error: `Missing document: ${req_.label}` }, { status: 400 });
        continue;
      }
      const bad = await pushDoc(req_.key, req_.label);
      if (bad) return bad;
    }

    // ── Save ──
    await s.ref.update({
      documentStatus: 'Uploaded',
      documents: docList,
      documentNotes: 'Submitted by the candidate via the secure document link.',
      candidateDocDetails: { ...details, references, employment: { type: employmentType, companies, resumeCompanies } },
      ...photoUpdate,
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

    // ── Notify HR (requester, uploader, HR-round interviewer, resume reviewer) + reporting manager ──
    const recipients = Array.from(new Set(
      [
        s.data.documentRequestedByEmail,
        s.data.createdByEmail,
        s.data.hrInterviewerEmail,
        s.data.resumeReviewedByEmail,
        s.data.reportingManagerEmail,
      ]
        .map((e: any) => (typeof e === 'string' ? e.trim().toLowerCase() : ''))
        .filter((e: string) => e.includes('@'))
    ));
    for (const to of recipients) {
      await sendInterviewEmail({
        candidateName: s.data.candidateName || 'Candidate',
        candidateEmail: to, // recipient
        jobRole: s.data.candidateDesignation || 'Not specified',
        experience: String(s.data.experience || ''),
        location: String(s.data.location || ''),
        interviewerName: s.data.candidateName || 'Candidate',
        stage: 'Document Verification',
        senderRole: 'system',
        emailType: 'documents_submitted',
        candidateId: s.id,
        threadMessageId: s.data.emailThreadMessageId || '',
      }).catch(err => console.error('[documents/submit] email failed for', to, err));
    }

    return NextResponse.json({ success: true });
  } catch (e: any) {
    console.error('[documents/submit]', e);
    return NextResponse.json({ error: 'Submission failed. Please try again.' }, { status: 500 });
  }
}