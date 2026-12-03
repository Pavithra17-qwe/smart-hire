import { NextRequest, NextResponse } from 'next/server';
import { getSessionByToken, sessionState } from '@/lib/documentSession';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  const s = await getSessionByToken(token);
  if (!s) return NextResponse.json({ state: 'invalid' }, { status: 404 });

  const state = sessionState(s.data);
  if (state !== 'valid') return NextResponse.json({ state });

  return NextResponse.json({
    state,
    candidateName:  s.data.candidateName || '',
    candidateEmail: s.data.candidateEmail || '',
    candidatePhone: s.data.phoneNumber || s.data.candidatePhone || '',
    jobRole:        s.data.candidateDesignation || '',
    expiresAt:      s.data.documentUploadExpiresAt?.toMillis?.() ?? null,

    // NEW: prefill + re-upload info
    details:           s.data.candidateDocDetails || null,
    reuploadReason:    s.data.documentReuploadReason || '',
    previousDocuments: s.data.documentsPrevious || [],
  });
}