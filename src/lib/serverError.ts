import { NextResponse } from 'next/server';

/** JSON response with a readable reason for an unexpected server error. The full error is printed in the terminal. */
export function serverErrorResponse(tag: string, err: any) {
  console.error(`[${tag}] unexpected error:`, err);
  const msg = String(err?.message || err || '');
  const code = String(err?.code ?? '');
  let error = 'The server could not complete the request. Check the server log for details.';
  if (code === '8' || /RESOURCE_EXHAUSTED|quota/i.test(msg)) error = 'The Firestore quota has been used up. Try again after it resets, or check usage in the Firebase console.';
  else if (code === '16' || code === '7' || /UNAUTHENTICATED|PERMISSION_DENIED|default credentials|private key/i.test(msg)) error = 'The server could not sign in to Firestore. Check the Firebase Admin credentials in the environment settings.';
  else if (code === '14' || code === '4' || /UNAVAILABLE|DEADLINE_EXCEEDED|ENOTFOUND|ETIMEDOUT|ECONNRE/i.test(msg)) error = 'The server could not reach Firestore. Check the internet connection and try again.';
  // Raw message only while developing, never in production
  if (process.env.NODE_ENV !== 'production' && msg) error += ` (${msg.slice(0, 200)})`;
  return NextResponse.json({ error }, { status: 500 });
}
