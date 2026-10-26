import { NextResponse } from 'next/server';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const s3 = new S3Client({
  region: process.env.B2_REGION!,
  endpoint: process.env.B2_ENDPOINT!,
  credentials: {
    accessKeyId: process.env.B2_KEY_ID!,       // use the same env names as sign-upload
    secretAccessKey: process.env.B2_APPLICATION_KEY!,
  },
});

const BUCKET = 'smarthire-interviews';
const ALLOWED_PREFIX = 'smarthire/interviews/';

// Accepts a raw key, an S3 URL, or a B2 friendly URL
function extractKey(ref: string): string {
  let key = ref;
  if (/^https?:\/\//i.test(ref)) {
    key = new URL(ref).pathname.replace(/^\/+/, '');
    if (key.startsWith(`file/${BUCKET}/`)) key = key.slice(`file/${BUCKET}/`.length);
    else if (key.startsWith(`${BUCKET}/`)) key = key.slice(BUCKET.length + 1);
  }
  return decodeURIComponent(key);
}

export async function POST(req: Request) {
  try {
    const { videoRef } = await req.json();
    if (!videoRef || typeof videoRef !== 'string') {
      return NextResponse.json({ error: 'Missing videoRef' }, { status: 400 });
    }
    const key = extractKey(videoRef);
    if (!key.startsWith(ALLOWED_PREFIX) || key.includes('..')) {
      return NextResponse.json({ error: 'Invalid video key' }, { status: 400 });
    }
    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: BUCKET, Key: key, ResponseContentType: 'video/webm' }),
      { expiresIn: 3600 },
    );
    return NextResponse.json({ url });
  } catch (err: any) {
    console.error('[sign-view] failed:', err);
    return NextResponse.json(
      {
        error: `Could not create video link: ${err?.name || 'Error'} - ${err?.message || 'unknown'}`,
        envPresent: {
          B2_REGION: !!process.env.B2_REGION,
          B2_ENDPOINT: !!process.env.B2_ENDPOINT,
          B2_KEY_ID: !!process.env.B2_KEY_ID,
          B2_APP_KEY: !!process.env.B2_APPLICATION_KEY,
        },
      },
      { status: 500 },
    );
  }
}