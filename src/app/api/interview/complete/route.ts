// app/api/interview/complete/route.ts
import { NextRequest, NextResponse } from 'next/server';
import * as admin from 'firebase-admin';

// ─── Firebase Admin (lazy singleton) ────────────────────────────────────────
function getFirestore() {
  if (!admin.apps.length) {
    const firebaseConfig = process.env.FIREBASE_CONFIG
      ? JSON.parse(process.env.FIREBASE_CONFIG)
      : null;
    if (firebaseConfig) {
      admin.initializeApp({ credential: admin.credential.cert(firebaseConfig) });
    } else {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId:   process.env.FIREBASE_PROJECT_ID!,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
          privateKey:  process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n')!,
        }),
      });
    }
  }
  return admin.firestore();
}

// NOTE: Cloudinary config, toSlug() and transcribeAudio() were removed —
// they were unused since the upload moved to a direct browser -> Backblaze B2 PUT.

export const maxDuration = 300;

// ─── POST — accepts JSON only, no video binary ──────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const body           = await req.json();
    const videoUrl       = body.videoUrl       as string;
    const token          = body.token          as string;
    const candidateId    = body.candidateId    as string;
    const transcriptsMap = (body.transcripts ?? {}) as Record<string, string>;

    if (!videoUrl || !token || !candidateId) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // Build full transcript string from speech recognition map
    const transcript = Object.entries(transcriptsMap)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([i, t]) => `Q${Number(i) + 1}: ${t}`)
      .join('\n\n');

    console.log(`[complete] transcript: ${transcript.length} chars | videoUrl: ${videoUrl}`);

    // ── Save to ai_interviews ────────────────────────────────────────────────
    const db = getFirestore();
    const interSnap = await db
      .collection('ai_interviews')
      .where('token', '==', token)
      .limit(1)
      .get();

    if (!interSnap.empty) {
      await interSnap.docs[0].ref.update({
        mergedVideoUrl: videoUrl,
        fullTranscript: transcript,
        ...Object.fromEntries(
          Object.entries(transcriptsMap).map(([i, t]) => [
            `answers_map.q${i}`,
            { transcript: t, questionIdx: Number(i), savedAt: new Date().toISOString() },
          ])
        ),
      });
      console.log('[complete] ai_interviews updated');
    } else {
      console.error('[complete] No ai_interviews doc found for token:', token);
    }

    // ── Save to candidates doc ───────────────────────────────────────────────
    const candRef = db.collection('candidates').doc(candidateId);
    await candRef.set(
      {
        videoAnswers: admin.firestore.FieldValue.arrayUnion({
          questionIdx:  0,
          videoUrl,
          transcript,
          uploadedAt:   new Date().toISOString(),
          isMerged:     true,
        }),
        // Never save an empty value (videoUrl is validated above, so it is always set here).
        // This is what the "Watch Recording" button reads first.
        ...(videoUrl ? { l1AIVideoUrl: videoUrl } : {}),
        interviewStatus:      'submitted',
        interviewSubmittedAt: admin.firestore.FieldValue.serverTimestamp(),
        lastToken:            token,
      },
      { merge: true },
    );

    console.log(`[complete] Done for ${candidateId}`);
    return NextResponse.json({ success: true, videoUrl, transcript });

  } catch (err: any) {
    console.error('[complete] Failed:', err);
    return NextResponse.json({ error: 'Failed', detail: err.message }, { status: 500 });
  }
}