import { NextRequest, NextResponse } from 'next/server';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const b2 = new S3Client({
  region:   process.env.B2_REGION!,
  endpoint: process.env.B2_ENDPOINT!,
  credentials: {
    accessKeyId:     process.env.B2_KEY_ID!,
    secretAccessKey: process.env.B2_APPLICATION_KEY!,
  },
});

function toSlug(str: string, maxLen = 60): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9@._-]/g, '_')
    .replace(/_+/g, '_')
    .substring(0, maxLen);
}

export async function POST(req: NextRequest) {
  try {
    const { token, candidateId, candidateName, candidateEmail } = await req.json();

    const folder = `smarthire/interviews/${toSlug(`${candidateName}_${candidateEmail ?? ''}`)}`;
    const key    = `${folder}/full_interview_${token}.webm`;

    const command = new PutObjectCommand({
      Bucket:      process.env.B2_BUCKET_NAME!,
      Key:         key,
      ContentType: 'video/webm',
    });

    const uploadUrl = await getSignedUrl(b2, command, { expiresIn: 600 });
    const publicUrl = `${process.env.B2_PUBLIC_URL}/${key}`;

    return NextResponse.json({ uploadUrl, publicUrl, key });

  } catch (err: any) {
    console.error('[sign-upload] Failed:', err);
    return NextResponse.json({ error: 'Failed', detail: err.message }, { status: 500 });
  }
}