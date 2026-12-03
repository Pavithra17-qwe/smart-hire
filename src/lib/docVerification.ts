// Shared by the Document Verification & BGC module (client pages AND API routes).
// No server-only imports here.
import { DOCUMENT_REQUIREMENTS } from '@/lib/documentRequirements';

/* ───────────── Documents ───────────── */

export const RESUME_KEY = 'resume';

// Only these document statuses allow HR to approve / reject individual files
export const REVIEWABLE_DOC_STATUSES = ['Uploaded', 'On Hold', 'Verified'];
// A re-upload request re-opens the candidate's secure link, so only while awaiting review
export const REUPLOAD_ALLOWED_STATUS = 'Uploaded';

export type DocReviewState = 'Pending' | 'Verified' | 'Rejected';

export type DocReview = {
  status: 'Verified' | 'Rejected';
  path: string;                 // the exact file version that was reviewed
  reason?: string;
  byName: string;
  byUid: string;
  byEmail?: string;
  at: any;                      // Firestore Timestamp
  reuploadRequested?: boolean;
  reuploadRequestedAt?: any;
};

export type CandidateFile = {
  key: string;
  type: string;                 // display name, e.g. "10th Marksheet"
  name: string;                 // original file name
  path: string;                 // B2 object key, or "resume:<name>" for the resume
  size?: number;
  contentType?: string;
  uploadedAt?: number | any;
  source: 'upload' | 'resume';
};

export type HistoryFile = CandidateFile & {
  status: 'Rejected';
  reason?: string;
  reviewedByName?: string;
  reviewedAt?: any;
  archivedAt?: any;
};

export const resumePath = (c: any) => `resume:${c?.resumeFile?.name || 'resume'}`;

/** Files currently on record. While a re-upload is pending, `documents` is empty, so fall back to `documentsPrevious`. */
export function currentFiles(c: any): { files: CandidateFile[]; awaitingReupload: boolean } {
  const docs: any[] = Array.isArray(c?.documents) ? c.documents : [];
  const prev: any[] = Array.isArray(c?.documentsPrevious) ? c.documentsPrevious : [];
  const awaitingReupload = !docs.length && c?.documentStatus === 'Pending' && !!c?.documentReuploadReason;
  const src = docs.length ? docs : awaitingReupload ? prev : [];
  const files: CandidateFile[] = src
    .filter(d => d && d.key && d.path)
    .map(d => ({ key: d.key, type: d.type || d.key, name: d.name || '', path: d.path, size: d.size, contentType: d.contentType, uploadedAt: d.uploadedAt, source: 'upload' as const }));
  if (c?.resumeFile?.data) {
    files.unshift({
      key: RESUME_KEY, type: 'Resume', name: c.resumeFile.name || 'resume', path: resumePath(c),
      contentType: c.resumeFile.type || 'application/pdf', uploadedAt: c.createdDate || c.createdAt, source: 'resume',
    });
  }
  return { files, awaitingReupload };
}

/** Review state of one file. A new upload (different path) is automatically back to Pending. */
export function reviewOf(c: any, key: string, path: string): { state: DocReviewState; review?: DocReview } {
  const r: DocReview | undefined = c?.docVerification?.[key];
  if (r && r.path === path) return { state: r.status === 'Verified' ? 'Verified' : 'Rejected', review: r };
  return { state: 'Pending' };
}

export function documentHistory(c: any): HistoryFile[] {
  return Array.isArray(c?.documentHistory) ? c.documentHistory : [];
}

export type OverallDocStatus = 'Pending' | 'In Progress' | 'Verified' | 'Rejected';

/**
 * Overall document verification status.
 *  - Pending     → nothing reviewed yet (or the candidate hasn't submitted)
 *  - In Progress → HR has started reviewing
 *  - Verified    → every mandatory document is approved (or the pipeline already verified them)
 *  - Rejected    → at least one document was rejected / re-upload is required
 */
export function computeDocOverall(c: any): { status: OverallDocStatus; label: string } {
  const ds = c?.documentStatus;
  if (ds === 'Rejected') return { status: 'Rejected', label: 'Rejected' };
  if (ds === 'Verified') return { status: 'Verified', label: 'Verified' };
  if (ds === 'Pending') {
    return c?.documentReuploadReason
      ? { status: 'Rejected', label: 'Re-upload Required' }
      : { status: 'Pending', label: 'Awaiting Upload' };
  }

  const uploads: any[] = Array.isArray(c?.documents) ? c.documents : [];
  const { files } = currentFiles(c);
  const states = files.map(f => reviewOf(c, f.key, f.path).state);
  if (states.includes('Rejected')) return { status: 'Rejected', label: 'Rejected' };
  if (!uploads.length) return { status: 'Pending', label: 'Pending' };

  const allMandatoryApproved = DOCUMENT_REQUIREMENTS.filter(r => r.required).every(r => {
    const f = uploads.find(d => d.key === r.key);
    return !!f && reviewOf(c, r.key, f.path).state === 'Verified';
  });
  if (allMandatoryApproved) return { status: 'Verified', label: 'Verified' };
  if (states.includes('Verified')) return { status: 'In Progress', label: 'In Progress' };
  return { status: 'Pending', label: 'Pending Review' };
}

/** Rejected files that have not yet been sent back to the candidate (resume excluded – it can't be re-uploaded via the link). */
export function rejectedAwaitingRequest(c: any): CandidateFile[] {
  return currentFiles(c).files.filter(f => {
    if (f.source !== 'upload') return false;
    const { state, review } = reviewOf(c, f.key, f.path);
    return state === 'Rejected' && !review?.reuploadRequested;
  });
}

/* ───────────── Background check ───────────── */

export const BGC_CATEGORIES = [
  { key: 'identity',   label: 'Identity Verification',   hint: 'Aadhaar / PAN / government ID match' },
  { key: 'education',  label: 'Education Verification',  hint: 'Marksheets & degree with the institution' },
  { key: 'employment', label: 'Employment Verification', hint: 'Previous employers, tenure & designation' },
  { key: 'address',    label: 'Address Verification',    hint: 'Current & permanent address' },
  { key: 'reference',  label: 'Reference Verification',  hint: 'Professional references' },
] as const;
export type BgcCategoryKey = typeof BGC_CATEGORIES[number]['key'];

export const BGC_STATUSES = ['Not Started', 'In Progress', 'Verified', 'Failed', 'On Hold'] as const;
export type BgcStatus = typeof BGC_STATUSES[number];

export type BgcEntry = {
  status: BgcStatus;
  remarks?: string;
  verifiedByName?: string;
  verifiedByUid?: string;
  verifiedByEmail?: string;
  verificationDate?: string;    // yyyy-mm-dd
  updatedAt?: any;
};

export type BgcOverall = 'Not Started' | 'In Progress' | 'Completed';

export function bgcEntry(c: any, key: string): BgcEntry {
  return c?.bgc?.[key] || { status: 'Not Started' };
}

export function computeBgcOverall(c: any): { status: BgcOverall; failed: number } {
  const statuses = BGC_CATEGORIES.map(k => bgcEntry(c, k.key).status);
  const failed = statuses.filter(s => s === 'Failed').length;
  if (statuses.every(s => s === 'Not Started')) return { status: 'Not Started', failed };
  if (statuses.every(s => s === 'Verified' || s === 'Failed')) return { status: 'Completed', failed };
  return { status: 'In Progress', failed };
}

/* ───────────── Shared display helpers ───────────── */

export const toMs = (t: any): number =>
  !t ? 0 : typeof t === 'number' ? t : t.seconds ? t.seconds * 1000 : t.toMillis ? t.toMillis() : new Date(t).getTime() || 0;

export const fmtDate = (t: any) => {
  const ms = toMs(t);
  return ms ? new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
};
export const fmtDateTime = (t: any) => {
  const ms = toMs(t);
  return ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
};

export const fileKind = (contentType?: string, name?: string) => {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('pdf') || /\.pdf$/i.test(name || '')) return 'PDF';
  if (ct.includes('png') || /\.png$/i.test(name || '')) return 'PNG';
  if (ct.includes('jpeg') || ct.includes('jpg') || /\.jpe?g$/i.test(name || '')) return 'JPG';
  if (ct.includes('word') || /\.docx?$/i.test(name || '')) return 'DOC';
  return 'File';
};

export const candidatePhone = (c: any) =>
  c?.phoneNumber || c?.candidatePhone || c?.phone || c?.candidateDocDetails?.personal?.phone || '';

export const candidateJoiningDate = (c: any) =>
  c?.offerDetails?.joiningDate || c?.onboardingJoiningDate || c?.offerApprovalForm?.joiningDate || '';

/** Candidates that have reached the document stage */
export const inDocumentModule = (c: any) => !!c?.documentStatus && c.documentStatus !== 'Locked';
