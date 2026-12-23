import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebaseAdmin';
import { avpView, isAvpOf, requireApproverLogin } from '@/lib/ctcNegotiation';
import { flowErrorResponse } from '@/lib/flowResponse';

export const runtime = 'nodejs';

// GET → CTC negotiations waiting for the signed-in AVP
export async function GET(req: NextRequest) {
  try {
    const login = await requireApproverLogin(req);
    const snap = await adminDb.collection('candidates').where('offerApproval.stage', '==', 'negotiation')
      .select('candidateName', 'candidateDesignation', 'offerApproval', 'ctcNegotiations').get(); // skips the resume data
    const items = snap.docs
      .map((d: any) => ({ id: d.id, c: d.data() }))
      .filter(({ c }: any) => isAvpOf(c.offerApproval, login.email))
      .map(({ id, c }: any) => avpView(id, c));
    return NextResponse.json({ items });
  } catch (err) { return flowErrorResponse('offer-approval/avp-queue', err); }
}
