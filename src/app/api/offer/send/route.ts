import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { randomUUID } from 'crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebaseAdmin';

export const runtime = 'nodejs';

const MAX_BYTES = 4 * 1024 * 1024;
const COMPANY = process.env.COMPANY_NAME || 'QAonCloud'; // ⚠ set COMPANY_NAME in your env

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const v = (s: unknown) => (String(s ?? '').trim() ? String(s).trim() : '—');
const dmy = (d?: string) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC' }) : '—');
const extractAddress = (s: string) => { const m = s.match(/<([^>]+)>/); return (m ? m[1] : s).trim(); };

export async function POST(req: NextRequest) {
  // ── Auth: HR only ──
  let uid = '';
  let hrEmail = '';
  try {
    const idToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const decoded = await adminAuth.verifyIdToken(idToken);
    uid = decoded.uid; hrEmail = decoded.email || '';
  } catch { return NextResponse.json({ error: 'Unauthorized' }, { status: 401 }); }

  const userSnap = await adminDb.collection('users').doc(uid).get();
  if (userSnap.data()?.role !== 'hr') return NextResponse.json({ error: 'Only HR can send offers.' }, { status: 403 });
  const hrName = userSnap.data()?.displayName || userSnap.data()?.name || hrEmail;

  // ── Parse multipart ──
  const fd = await req.formData().catch(() => null);
  if (!fd) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const candidateId = String(fd.get('candidateId') || '');
  const replyTo = String(fd.get('replyTo') || '');
  let f: any = {};
  try { f = JSON.parse(String(fd.get('form') || '{}')); } catch {}
  const file = fd.get('offerLetter') as File | null;

  if (!candidateId) return NextResponse.json({ error: 'Missing candidateId.' }, { status: 400 });
  if (!file || file.type !== 'application/pdf') return NextResponse.json({ error: 'Offer letter PDF is required.' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Offer letter must be 4 MB or smaller.' }, { status: 400 });
  for (const k of ['candidateName', 'designation', 'workLocation', 'workMode', 'joiningDate', 'proposedCtc', 'offerExpiryDate']) {
    if (!String(f[k] ?? '').trim()) return NextResponse.json({ error: `Missing field: ${k}` }, { status: 400 });
  }

  // ── Candidate must be ready for an offer ──
  const candRef = adminDb.collection('candidates').doc(candidateId);
  const cand: any = (await candRef.get()).data();
  if (!cand) return NextResponse.json({ error: 'Candidate not found.' }, { status: 404 });
  if (cand.offerStatus !== 'Pending') return NextResponse.json({ error: 'The offer stage is not open for this candidate.' }, { status: 409 });
  if (!cand.candidateEmail) return NextResponse.json({ error: 'Candidate has no email address.' }, { status: 400 });

  // ── Secure token ──
  const token = randomUUID() + randomUUID().replace(/-/g, '');
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '');
  const acceptUrl = `${baseUrl}/offer-response/${token}?d=accept`;
  const rejectUrl = `${baseUrl}/offer-response/${token}?d=reject`;
  const expiresAt = Timestamp.fromDate(new Date(`${f.offerExpiryDate}T23:59:59+05:30`)); // IST end-of-day
  const now = Timestamp.now();

  await adminDb.collection('offer_response_tokens').doc(token).set({ candidateId, createdAt: now, expiresAt });

  // ── Build email ──
  const attachName = `Offer_Letter_${String(f.candidateName).trim().replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;
  const name = String(f.candidateName).trim();
  const deadline = dmy(f.offerExpiryDate);
  const h3 = 'margin:22px 0 8px;font-size:13px;letter-spacing:.06em;color:#0B2A5B;border-bottom:1px solid #E5E7EB;padding-bottom:4px';

  const html = `
  <div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#111827;max-width:680px">
    <p>Dear ${esc(name)},</p>
    <p><strong>Congratulations!</strong></p>
    <p>We are pleased to inform you that you have been successfully selected for the position of <strong>${esc(v(f.designation))}</strong> at <strong>${esc(COMPANY)}</strong>.</p>
    <p>We are delighted to offer you this opportunity and look forward to having you as part of our team.</p>

    <h3 style="${h3}">OFFER LETTER ATTACHMENT</h3>
    <p>Please find your official offer letter attached to this email in PDF format.</p>
    <p style="margin:4px 0"><strong>Attachment:</strong> ${esc(attachName)}</p>
    <p>Kindly review the attached offer letter carefully, including the salary structure, terms and conditions, and joining details.</p>

    <h3 style="${h3}">OFFER ACCEPTANCE</h3>
    <p>After reviewing the offer letter, please confirm your decision by selecting one of the options below.</p>

    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0 10px">
      <tr>
        <td style="padding-right:12px">
          <a href="${acceptUrl}" target="_blank" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 30px;border-radius:8px">✓ Accept Offer</a>
        </td>
        <td>
          <a href="${rejectUrl}" target="_blank" style="display:inline-block;background:#DC2626;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 30px;border-radius:8px">✕ Reject Offer</a>
        </td>
      </tr>
    </table>

    <p style="margin:4px 0"><strong>ACCEPT OFFER:</strong> By clicking Accept Offer, you confirm your acceptance of the employment offer and agree to proceed with the onboarding formalities.</p>
    <p style="margin:4px 0"><strong>REJECT OFFER:</strong> If you do not wish to proceed with this opportunity, please click Reject Offer and provide your reason for rejection.</p>

    <p style="margin-top:16px"><strong>Offer Response Deadline:</strong> ${esc(deadline)}</p>
    <p>If you have any questions or need clarification regarding the offer, please feel free to contact our HR team.</p>
    <p>We look forward to welcoming you aboard!</p>
    <p style="margin-top:24px">Best Regards,<br/>The SmartHire HR Team</p>
    <p style="color:#9CA3AF;font-size:11px">These links are personal to you. Please do not forward this email.</p>
  </div>`;

  const text = [
    `Dear ${name},`, '', 'Congratulations!', '',
    `We are pleased to inform you that you have been successfully selected for the position of ${v(f.designation)} at ${COMPANY}.`,
    'We are delighted to offer you this opportunity and look forward to having you as part of our team.', '',
    'OFFER LETTER ATTACHMENT',
    'Please find your official offer letter attached to this email in PDF format.',
    `Attachment: ${attachName}`,
    'Kindly review the attached offer letter carefully, including the salary structure, terms and conditions, and joining details.', '',
    'OFFER ACCEPTANCE',
    `ACCEPT OFFER: ${acceptUrl}`,
    `REJECT OFFER (reason required): ${rejectUrl}`, '',
    `Offer Response Deadline: ${deadline}`, '',
    'If you have any questions, please contact our HR team.',
    'We look forward to welcoming you aboard!', '',
    'Best Regards,', 'The SmartHire HR Team',
  ].join('\n');

  // ── Send ──
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    const fromAddress = extractAddress(process.env.SMTP_FROM || process.env.SMTP_USER || '');
    const replyOk = /^\S+@\S+\.\S+$/.test(replyTo) ? replyTo : undefined;

    await transporter.sendMail({
      from: { name: 'SmartHire HR Team', address: fromAddress },
      to: cand.candidateEmail,
      cc: replyOk,
      replyTo: replyOk,
      subject: `Job Offer – ${v(f.designation)} at DesiCrew`,
      text, html,
      attachments: [{ filename: attachName, content: Buffer.from(await file.arrayBuffer()), contentType: 'application/pdf' }],
    });
  } catch (err) {
    console.error('[offer/send] SMTP failed:', err);
    return NextResponse.json({ error: 'Offer email could not be sent. Please try again.' }, { status: 502 });
  }

  // ── Record on the candidate ──
  const { roundsCleared, finalFeedback, ...rest } = f;
  await candRef.update({
    offerStatus: 'Released',
    offerDetails: { ...rest, offerLetterName: attachName, offerLetterSize: file.size, sentByEmail: hrEmail, sentByName: hrName },
    offerSentAt: now,
    offerExpiresAt: expiresAt,
    offerResponse: { decision: null, decidedAt: null, reason: '' },
    lastUpdated: now,
  });

  return NextResponse.json({ ok: true });
}