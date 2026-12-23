import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebaseAdmin';
import { FlowError, appBaseUrl, avpView, decideNegotiation, requireApproverLogin, text } from '@/lib/ctcNegotiation';
import { flowErrorResponse } from '@/lib/flowResponse';

export const runtime = 'nodejs';

async function loadToken(token: string) {
  const t: any = token.length < 20 ? null : (await adminDb.collection('offer_approval_tokens').doc(token).get()).data();
  if (!t || t.kind !== 'negotiation') throw new FlowError(404, 'This link is invalid or has been replaced by a newer one.');
  return t as { candidateId: string; cycle: number };
}

// GET ?token= → details for the page (records nothing, so mail-scanner prefetch is harmless)
export async function GET(req: NextRequest) {
  try {
    const t = await loadToken(text(req.nextUrl.searchParams.get('token'), 200));
    const c: any = (await adminDb.collection('candidates').doc(t.candidateId).get()).data();
    if (!c) throw new FlowError(404, 'This request no longer exists.');
    return NextResponse.json({ ...avpView(t.candidateId, c), cycle: t.cycle });
  } catch (err) { return flowErrorResponse('offer-approval/negotiation-decide', err); }
}

// POST { decision, alternativeCtc?, comments?, token }              → from the AVP's personal email link
// POST { decision, alternativeCtc?, comments?, candidateId, cycle } → from the AVP approvals page (signed in as that AVP)
export async function POST(req: NextRequest) {
  try {
    const b = await req.json().catch(() => ({} as any));
    const common = { decision: b.decision, alternativeCtc: b.alternativeCtc, comments: b.comments, baseUrl: appBaseUrl(req) };
    if (b.token) {
      const token = text(b.token, 200);
      const t = await loadToken(token);
      return NextResponse.json(await decideNegotiation({ ...common, candidateId: t.candidateId, cycle: t.cycle, via: 'email', token }));
    }
    const login = await requireApproverLogin(req);
    const candidateId = text(b.candidateId, 200);
    if (!candidateId) throw new FlowError(400, 'Missing candidateId.');
    return NextResponse.json(await decideNegotiation({ ...common, candidateId, cycle: Number(b.cycle), via: 'dashboard', login }));
  } catch (err) { return flowErrorResponse('offer-approval/negotiation-decide', err); }
}
