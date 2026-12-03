import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebaseAdmin';

export const runtime = 'nodejs';

async function loadToken(token: string) {
  if (!token || token.length < 20) return null;
  const s = await adminDb.collection('offer_response_tokens').doc(token).get();
  return s.exists ? (s.data() as { candidateId: string; expiresAt: Timestamp }) : null;
}

const dmy = (d?: string) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC' }) : '—');

// Why can't the candidate respond right now? ('' = they can)
function blockedReason(c: any, t: { expiresAt: Timestamp }): string {
  const decision = c?.offerResponse?.decision;
  if (decision) return `You have already ${String(decision).toLowerCase()} this offer.`;
  if (c?.offerStatus === 'On Hold') return 'This offer is currently on hold. Please contact the HR team.';
  if (c?.offerStatus !== 'Released') return 'This offer is no longer open for response.';
  const exp = (c.offerExpiresAt || t.expiresAt) as Timestamp;
  if (exp && exp.toMillis() < Date.now()) return 'The response deadline for this offer has passed. Please contact the HR team.';
  return '';
}

// GET → info for the page (records nothing, so email-scanner prefetch is harmless)
export async function GET(req: NextRequest) {
  const t = await loadToken(req.nextUrl.searchParams.get('token') || '');
  if (!t) return NextResponse.json({ error: 'This link is invalid.' }, { status: 404 });
  const c: any = (await adminDb.collection('candidates').doc(t.candidateId).get()).data();
  if (!c?.offerDetails) return NextResponse.json({ error: 'This offer no longer exists.' }, { status: 404 });
  const exp = (c.offerExpiresAt || t.expiresAt) as Timestamp;
  return NextResponse.json({
    candidateName: c.candidateName || '',
    designation: c.offerDetails.designation || c.candidateDesignation || '',
    ctc: c.offerDetails.proposedCtc || '',
    joiningDate: dmy(c.offerDetails.joiningDate),
    deadline: exp ? exp.toDate().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) : '',
    blocked: blockedReason(c, t),
  });
}

// POST → record the decision
export async function POST(req: NextRequest) {
  const { token, decision, reason } = await req.json().catch(() => ({} as any));
  if (decision !== 'accept' && decision !== 'reject') return NextResponse.json({ error: 'Invalid decision.' }, { status: 400 });
  const cleanReason = String(reason || '').trim();
  if (decision === 'reject' && !cleanReason) return NextResponse.json({ error: 'Please provide a reason for rejecting the offer.' }, { status: 400 });

  const t = await loadToken(token);
  if (!t) return NextResponse.json({ error: 'This link is invalid.' }, { status: 404 });

  const ref = adminDb.collection('candidates').doc(t.candidateId);
  let blocked = '';
  let cand: any = null;

  try {
    await adminDb.runTransaction(async tx => {
      const c: any = (await tx.get(ref)).data();
      const why = blockedReason(c, t);
      if (why) { blocked = why; return; }

      const now = Timestamp.now();
      const base: Record<string, any> = {
        'offerResponse.decision': decision === 'accept' ? 'Accepted' : 'Rejected',
        'offerResponse.decidedAt': now,
        'offerResponse.reason': cleanReason,
        lastUpdated: now,
      };
      if (decision === 'accept') {
        tx.update(ref, {
          ...base,
          offerStatus: 'Accepted',
          offerFeedback: 'Offer accepted by the candidate via secure link.',
          onboardingStatus: 'Pending',               // ← unlocks the Onboarding stage
        });
      } else {
        tx.update(ref, {
          ...base,
          offerStatus: 'Rejected',
          offerFeedback: cleanReason,
          finalStatus: 'Rejected',
          rejectionDate: now,
        });
      }
      cand = c;
    });
  } catch (err) {
    console.error('[offer-response] transaction failed:', err);
    return NextResponse.json({ error: 'Could not record your response. Please try again.' }, { status: 500 });
  }
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

  const word = decision === 'accept' ? 'Accepted' : 'Rejected';

  // Audit trail (best effort)
  try {
    await adminDb.collection('candidate_history').add({
      candidateId: t.candidateId, stage: 'Offer Stage',
      action: decision === 'accept' ? 'offer-accept' : 'offer-reject',
      status: word, feedback: decision === 'accept' ? '' : cleanReason,
      schedulingNotes: '', scheduledDate: null, timeSlot: null, panelUid: null, panelName: null,
      updatedBy: 'candidate', updatedByName: `${cand?.candidateName || 'Candidate'} (via offer link)`,
      updatedByRole: 'candidate', updatedAt: Timestamp.now(),
    });
  } catch (e) { console.error('[offer-response] history failed', e); }

  // Notify HR + uploader (best effort)
  try {
    const to = Array.from(new Set([cand?.offerDetails?.sentByEmail, cand?.createdByEmail].filter(Boolean)));
    if (to.length) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
      const m = (process.env.SMTP_FROM || process.env.SMTP_USER || '').match(/<([^>]+)>/);
      const fromAddress = (m ? m[1] : process.env.SMTP_FROM || process.env.SMTP_USER || '').trim();
      await transporter.sendMail({
        from: { name: 'SmartHire (HR)', address: fromAddress },
        to: to as string[],
        subject: `Offer ${word} – ${cand?.candidateName || ''}`,
        text:
          `${cand?.candidateName || 'The candidate'} has ${word.toUpperCase()} the offer for ${cand?.offerDetails?.designation || 'the role'}.` +
          (decision === 'reject' ? `\n\nReason: ${cleanReason}` : '\n\nThe Onboarding stage is now unlocked in SmartHire.') +
          '\n\n— SmartHire',
      });
    }
  } catch (e) { console.error('[offer-response] notify failed', e); }

  return NextResponse.json({ ok: true, decision: word });
}