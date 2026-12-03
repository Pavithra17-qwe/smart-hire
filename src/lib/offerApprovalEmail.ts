// Offer-approval request email — shared by /api/offer-approval/send (AVP) and /api/offer-approval/send-bh (Business Head).
// Server-only (uses nodemailer).
import nodemailer from 'nodemailer';

export const EMAIL_RE = /^\S+@\S+\.\S+$/;
const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const v = (s: unknown) => (String(s ?? '').trim() ? String(s).trim() : '—');
const fmtDate = (d?: string) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const SENDER_NAME = 'SmartHire (HR)';
const extractAddress = (s: string) => {
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
};

export const newApprovalToken = () =>
  globalThis.crypto.randomUUID() + globalThis.crypto.randomUUID().replace(/-/g, '');

/** The form fields that go into the email (everything except approver contact details). */
export function approvalFormSnapshot(f: any) {
  const { avpName, avpEmail, bhName, bhEmail, ...rest } = f || {};
  return rest;
}

function buildEmail(f: any, approverName: string, approveUrl: string, rejectUrl: string, hrName?: string) {
  const greeting = 'Hi Team,';
  const intro = `The document verification for ${v(f.candidateName)} has been completed successfully. Please review the candidate details below and select either Approve or Reject to confirm whether we can proceed with generating the offer letter.`;

  const sections: { title: string; rows: [string, string][] }[] = [
    { title: 'CANDIDATE DETAILS', rows: [
      ['Name', v(f.candidateName)], ['Total Experience', v(f.totalExperience)], ['Notice Period', v(f.noticePeriod)],
    ]},
    { title: 'ROLE & PROJECT DETAILS', rows: [
      ['Designation', v(f.designation)], ['Project / Client', v(f.projectClient)],
      ['Work Location & Mode', v(f.workLocationMode)], ['Employment Type', v(f.employmentType)],
      ['Proposed Joining Date', fmtDate(f.joiningDate)],
    ]},
    { title: 'SALARY DETAILS', rows: [
      ['Current CTC', v(f.currentCtc)], ['Expected CTC', v(f.expectedCtc)],
      ['Proposed Offer (CTC)', String(f.proposedCtc ?? '').trim() ? `${String(f.proposedCtc).trim()} per annum` : '—'],
      ['Fixed', `${v(f.fixed)} | Variable: ${v(f.variable)} | Other Benefits: ${v(f.otherBenefits)}`],
    ]},
    { title: 'VERIFICATION STATUS', rows: [
      ['Identity', 'Verified'], ['Education', 'Verified'], ['Employment History', 'Verified'],
      ['Background Check', v(f.backgroundCheck)],
    ]},
    { title: 'INTERVIEW SUMMARY', rows: [
      ['Rounds Cleared', v(f.roundsCleared)], ['Final Feedback', v(f.finalFeedback)], ['Recruiter', v(f.recruiter)],
    ]},
  ];

  const h3 = 'margin:22px 0 8px;font-size:13px;letter-spacing:.06em;color:#0B2A5B;border-bottom:1px solid #E5E7EB;padding-bottom:4px';

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#111827;max-width:680px">
      <p>${esc(greeting)}</p>
      <p>${esc(intro)}</p>
      ${sections.map(s => `
        <h3 style="${h3}">${s.title}</h3>
        <ul style="margin:0;padding-left:18px;line-height:1.8">
          ${s.rows.map(([k, val]) => `<li><strong>${esc(k)}:</strong> ${esc(val)}</li>`).join('')}
        </ul>`).join('')}

      <h3 style="${h3}">APPROVAL REQUIRED</h3>
      <p>Please review the details and select one of the following options:</p>
      <p style="margin:4px 0"><strong>APPROVE:</strong> Confirm approval to proceed with offer letter generation.</p>
      <p style="margin:4px 0"><strong>REJECT:</strong> Reject the candidate's offer letter process. Please provide a reason for rejection.</p>

      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 8px">
        <tr>
          <td style="padding-right:12px">
            <a href="${approveUrl}" target="_blank"
               style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 32px;border-radius:8px">
              ✓ Approve
            </a>
          </td>
          <td>
            <a href="${rejectUrl}" target="_blank"
               style="display:inline-block;background:#DC2626;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 32px;border-radius:8px">
              ✕ Reject
            </a>
          </td>
        </tr>
      </table>

      <p style="color:#374151">Your response will be recorded in the SmartHire system, and the next steps will be initiated based on your decision.</p>
      <p>Thank you for your time and approval.</p>
      <p style="margin-top:24px">Best regards,<br/>The SmartHire Team</p>
      ${hrName ? `<p style="color:#6B7280;font-size:12px">Sent via SmartHire by ${esc(hrName)}.</p>` : ''}
      <p style="color:#9CA3AF;font-size:11px">This link is personal to ${esc(approverName)}. Please do not forward it.</p>
    </div>`;

  const bullet = (rows: [string, string][]) => rows.map(([k, val]) => `* ${k}: ${val}`).join('\n');
  const text = [
    greeting, '', intro, '',
    ...sections.flatMap(s => [s.title, bullet(s.rows), '']),
    'APPROVAL REQUIRED',
    'Please review the details and select one of the following options:',
    `APPROVE: ${approveUrl}`,
    `REJECT (please provide a reason): ${rejectUrl}`, '',
    'Your response will be recorded in the SmartHire system, and the next steps will be initiated based on your decision.',
    'Thank you for your time and approval.', '',
    'Best regards,', 'The SmartHire Team',
    ...(hrName ? ['', `Sent via SmartHire by ${hrName}.`] : []),
  ].join('\n');

  return { html, text };
}

/** Sends one approver their personal approve / reject links. Throws if SMTP fails. */
export async function sendApprovalEmail(opts: {
  form: any; approverName: string; approverEmail: string; token: string; baseUrl: string; replyTo?: string; hrName?: string;
}) {
  const { form, approverName, approverEmail, token, baseUrl, replyTo, hrName } = opts;
  const link = (d: 'approve' | 'reject') => `${baseUrl.replace(/\/$/, '')}/offer-approval/${token}?d=${d}`;
  const { html, text } = buildEmail(form, approverName, link('approve'), link('reject'), hrName);
  const subject = `Offer Approval Request – ${v(form.candidateName)}${form.designation ? ` (${form.designation})` : ''}`;

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  const fromAddress = extractAddress(process.env.SMTP_FROM || process.env.SMTP_USER || '');

  await transporter.sendMail({
    from: { name: SENDER_NAME, address: fromAddress },
    to: `"${approverName}" <${approverEmail}>`,
    replyTo: EMAIL_RE.test(replyTo || '') ? replyTo : undefined,
    subject, text, html,
  });
}
