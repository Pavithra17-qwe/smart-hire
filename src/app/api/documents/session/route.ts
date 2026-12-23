import { NextRequest, NextResponse } from 'next/server';
import { getSessionByToken, sessionState } from '@/lib/documentSession';
import { extractResumeCompanies } from '@/ai/flows/candidate-resume-extraction-flow';

export const runtime = 'nodejs';

// Companies listed on the candidate's resume. Worked out once, then cached on the candidate.
// Bump EMPLOYER_PARSE_VERSION whenever the detection changes so cached lists are rebuilt.
const EMPLOYER_PARSE_VERSION = 3;
async function getResumeCompanies(s: { ref: any; data: any }): Promise<string[]> {
  const cached = s.data.resumeEmployers;
  if (cached?.version === EMPLOYER_PARSE_VERSION && Array.isArray(cached.companies)) return cached.companies;

  const file = s.data.resumeFile?.data
    ? s.data.resumeFile
    : s.data.resumeData
      ? { type: s.data.resumeType || 'application/pdf', data: s.data.resumeData }
      : null;
  if (!file?.data) return [];

  try {
    const companies = await extractResumeCompanies({ fileType: file.type || 'application/pdf', fileDataB64: file.data });
    await s.ref.update({ resumeEmployers: { version: EMPLOYER_PARSE_VERSION, companies } }).catch(() => { });
    return companies;
  } catch (err) {
    console.error('[documents/session] company extraction failed', err);
    return [];
  }
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  const s = await getSessionByToken(token);
  if (!s) return NextResponse.json({ state: 'invalid' }, { status: 404 });

  const state = sessionState(s.data);
  if (state !== 'valid') return NextResponse.json({ state });

  return NextResponse.json({
    state,
    candidateName: s.data.candidateName || '',
    candidateEmail: s.data.candidateEmail || '',
    candidatePhone: s.data.phoneNumber || s.data.candidatePhone || '',
    jobRole: s.data.candidateDesignation || '',
    expiresAt: s.data.documentUploadExpiresAt?.toMillis?.() ?? null,

    // NEW: prefill + re-upload info
    details: s.data.candidateDocDetails || null,
    reuploadReason: s.data.documentReuploadReason || '',
    previousDocuments: s.data.documentsPrevious || [],

    // Photo already on file, years of experience and resume companies (for Fresher / Experienced)
    candidatePhoto: s.data.candidatePhoto?.data ? { type: s.data.candidatePhoto.type || 'image/jpeg', data: s.data.candidatePhoto.data } : null,
    experienceYears: Number(s.data.experience) || 0,
    resumeCompanies: await getResumeCompanies(s),
  });
}