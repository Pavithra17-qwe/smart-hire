import { NextRequest, NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { adminDb, adminAuth } from '@/lib/firebaseAdmin';
import { b2Client, B2_BUCKET } from '@/lib/b2';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const idToken = (req.headers.get('authorization') || '')
      .replace(/^Bearer\s+/i, '');

    if (!idToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const userSnap = await adminDb.doc(`users/${decoded.uid}`).get();

    if (!['hr', 'admin'].includes(userSnap.data()?.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { candidateId, path } = await req.json();

    if (
      !candidateId ||
      typeof path !== 'string' ||
      !path.startsWith(`candidate_documents/${candidateId}/`)
    ) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    const command = new GetObjectCommand({
      Bucket: B2_BUCKET,
      Key: path,
    });

    const url = await getSignedUrl(b2Client, command, {
      expiresIn: 600,
    });

    return NextResponse.json({ url });

  } catch (e) {
    console.error('[documents/sign-view]', e);

    return NextResponse.json(
      { error: 'Could not open document' },
      { status: 500 }
    );
  }
}