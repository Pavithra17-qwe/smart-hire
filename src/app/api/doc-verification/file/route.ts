import { NextRequest, NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { adminDb } from '@/lib/firebaseAdmin';
import { b2Client, B2_BUCKET } from '@/lib/b2';
import { requireStaff, HttpError } from '@/lib/requireStaff';
import { documentHistory } from '@/lib/docVerification';

export const runtime = 'nodejs';

/*
 * POST /api/doc-verification/file   { candidateId, path, mode: 'inline' | 'attachment' }
 * Returns a 5-minute signed B2 URL for a candidate document (current, previous or archived version).
 */
export async function POST(req: NextRequest) {
  try {
    await requireStaff(req);
    const { candidateId, path, mode } = await req.json().catch(() => ({} as any));
    const id = String(candidateId || '').trim();
    const key = String(path || '');
    if (!id || !key) throw new HttpError(400, 'Missing document.');

    const snap = await adminDb.collection('candidates').doc(id).get();
    if (!snap.exists) throw new HttpError(404, 'Candidate not found.');
    const c: any = snap.data();

    // The file must belong to this candidate AND be one of its recorded documents
    const known = [
      ...(Array.isArray(c.documents) ? c.documents : []),
      ...(Array.isArray(c.documentsPrevious) ? c.documentsPrevious : []),
      ...documentHistory(c),
    ].find((d: any) => d?.path === key);
    if (!key.startsWith(`candidate_documents/${id}/`) || !known) throw new HttpError(404, 'Document not found.');

    const fileName = String(known.name || key.split('/').pop() || 'document').replace(/[^\w.\- ]/g, '_');
    const disposition = mode === 'attachment' ? `attachment; filename="${fileName}"` : `inline; filename="${fileName}"`;

    const url = await getSignedUrl(
      b2Client,
      new GetObjectCommand({
        Bucket: B2_BUCKET,
        Key: key,
        ResponseContentDisposition: disposition,
        ...(known.contentType ? { ResponseContentType: known.contentType } : {}),
      }),
      { expiresIn: 300 },
    );
    return NextResponse.json({ url, contentType: known.contentType || '', name: known.name || fileName });
  } catch (e: any) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[doc-verification/file]', e);
    return NextResponse.json({ error: 'Could not open the document.' }, { status: 500 });
  }
}
