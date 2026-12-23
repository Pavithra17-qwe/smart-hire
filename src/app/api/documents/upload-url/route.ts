import { NextRequest, NextResponse } from 'next/server';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { b2Client, B2_BUCKET } from '@/lib/b2';
import { getSessionByToken, sessionState } from '@/lib/documentSession';
import {
  requirementForKey,
  MAX_DOC_BYTES,
  ALLOWED_DOC_TYPES,
} from '@/lib/documentRequirements';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const { token, docKey, fileName, contentType, size } = await req.json();

    const s = await getSessionByToken(token);

    if (!s || sessionState(s.data) !== 'valid') {
      return NextResponse.json(
        { error: 'This link is invalid or has expired.' },
        { status: 403 }
      );
    }

    // Accepts "experience" and, for multi-file documents, "experience__<id>"
    if (!requirementForKey(docKey)) {
      return NextResponse.json(
        { error: 'Unknown document type.' },
        { status: 400 }
      );
    }

    if (!ALLOWED_DOC_TYPES.includes(contentType)) {
      return NextResponse.json(
        { error: 'Only PDF, JPG or PNG files are allowed.' },
        { status: 400 }
      );
    }

    if (!Number.isFinite(Number(size)) ||
      Number(size) <= 0 ||
      Number(size) > MAX_DOC_BYTES) {
      return NextResponse.json(
        { error: 'File must be 5 MB or smaller.' },
        { status: 400 }
      );
    }

    const safe = String(fileName || 'file')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(-80);

    const path =
      `candidate_documents/${s.id}/${docKey}_${Date.now()}_${safe}`;

    const command = new PutObjectCommand({
      Bucket: B2_BUCKET,
      Key: path,
      ContentType: contentType,
    });

    const uploadUrl = await getSignedUrl(
      b2Client,
      command,
      { expiresIn: 600 }
    );

    return NextResponse.json({
      uploadUrl,
      path,
      requiredHeaders: {
        'Content-Type': contentType,
      },
    });

  } catch (e: any) {
    console.error('[documents/upload-url]', e);

    return NextResponse.json(
      { error: 'Could not start upload.' },
      { status: 500 }
    );
  }
}