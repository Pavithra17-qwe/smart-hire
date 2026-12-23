import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { adminAuth } from '@/lib/firebaseAdmin';

export const runtime = 'nodejs';

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const SENDER_NAME = 'SmartHire (HR)';
// Set COMPANY_NAME in your env (e.g. COMPANY_NAME="Acme Technologies")
const COMPANY_NAME = process.env.COMPANY_NAME || 'our organization';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const v = (s: unknown) => (String(s ?? '').trim() ? String(s).trim() : '—');
const clean = (s: unknown) => String(s ?? '').replace(/[\r\n"<>]/g, '').trim();

const fmtDate = (d?: string) => {
  if (!d) return '—';
  const dt = new Date(d);
  return isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }); // DD/MM/YYYY
};

// Works whether SMTP_FROM is "me@x.com" or "Some Name <me@x.com>"
const extractAddress = (s: string) => {
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
};

export async function POST(req: NextRequest) {
  // ── Auth: only a signed-in user may trigger this ──
  try {
    const idToken = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!idToken) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    await adminAuth.verifyIdToken(idToken);
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { form: f, replyTo, hrName } = await req.json().catch(() => ({} as any));
  if (!f) return NextResponse.json({ error: 'Missing form data.' }, { status: 400 });

  // IT emails: list from the form (falls back to the older comma-separated itEmail)
  const listOf = (arr: unknown, csv: unknown) =>
    (Array.isArray(arr) ? arr : String(csv ?? '').split(','))
      .map(e => String(e ?? '').trim()).filter(Boolean);
  const itEmails = listOf(f.itEmails, f.itEmail);
  const hrEmails = listOf(f.hrEmails, f.hrEmail).filter(e => EMAIL_RE.test(e));
  const supportEmails = listOf(f.supportEmails, f.supportEmail).filter(e => EMAIL_RE.test(e));
  if (!itEmails.length || itEmails.some(e => !EMAIL_RE.test(e))) {
    return NextResponse.json({ error: 'At least one valid IT team email is required.' }, { status: 400 });
  }

  // Device specification for the IT team (Custom can list several devices)
  const ds = f.deviceSpec || {};
  const isCustomDevice = ds.mode === 'Custom';
  const cap = (s: unknown, n = 120) => String(s ?? '').trim().slice(0, n);
  const rawDevices: any[] = Array.isArray(ds.devices) ? ds.devices.slice(0, 10) : ds.deviceType ? [ds] : [];
  if (isCustomDevice) {
    if (!rawDevices.length)
      return NextResponse.json({ error: 'Add at least one device for a custom device specification.' }, { status: 400 });
    const bad = rawDevices.findIndex(d => !cap(d?.deviceType) || !cap(d?.os));
    if (bad >= 0)
      return NextResponse.json({ error: `Device ${bad + 1}: device type and operating system are required.` }, { status: 400 });
  }
  const deviceBlocks: { title: string; rows: [string, string][] }[] = isCustomDevice
    ? rawDevices.map((d, i) => ({
      title: rawDevices.length > 1 ? `Device ${i + 1} – ${cap(d.deviceType)}` : cap(d.deviceType),
      rows: ([
        ['Device Type', cap(d.deviceType)],
        ['Operating System', cap(d.os)],
        ['Processor', cap(d.processor)],
        ['RAM', cap(d.ram)],
        ['Storage', cap(d.storage)],
        ['Additional Software / Accessories', cap(d.notes, 500)],
      ] as [string, string][]).filter(([, val]) => val),
    }))
    : [{ title: '', rows: [['Specification', 'Default – standard company configuration']] }];
  const hasManagerEmail = !!f.managerEmail?.trim();
  if (hasManagerEmail && !EMAIL_RE.test(f.managerEmail.trim())) {
    return NextResponse.json({ error: 'Reporting manager email is not valid.' }, { status: 400 });
  }

  // Recipients: IT team always, reporting manager only if an email was added
  const recipients: { name: string; address: string }[] = itEmails.map(address => ({ name: clean(f.itName) || 'IT Team', address }));
  if (hasManagerEmail) {
    recipients.push({ name: clean(f.managerName) || 'Reporting Manager', address: f.managerEmail.trim() });
  }

  const subject = `Onboarding Setup – ${v(f.candidateName)}${f.designation ? ` (${f.designation})` : ''}`;

  const intro =
    `We are pleased to inform you that ${v(f.candidateName)} has accepted the employment offer for the position of ` +
    `${v(f.designation)} at ${COMPANY_NAME}.`;
  const intro2 =
    'As part of the onboarding process, please initiate the necessary arrangements to ensure a smooth joining experience.';

  const employeeRows: [string, string][] = [
    ['Candidate Name', v(f.candidateName)],
    ['Designation', v(f.designation)],
    ['Department / Project', v(f.projectClient)],
    ['Reporting Manager', v(f.reportingManager || f.managerName)],
    ['Work Location', v(f.workLocation)],
    ['Work Mode', v(f.workMode)],
    ['Proposed Joining Date', fmtDate(f.joiningDate)],
    ['Contact Number', v(f.candidatePhone)],
    ['Personal Email', v(f.candidateEmail)],
  ];

  const contactRows: [string, string][] = ([
    ['HR Name', clean(f.hrName)],
    ['HR Email', hrEmails.join(', ')],
    ['Support Email', supportEmails.join(', ')],
  ] as [string, string][]).filter(([, val]) => val);

  const requirements: { title: string; items: string[] }[] = [
    {
      title: '1. IT Team – System & Access Setup', items: [
        isCustomDevice
          ? `Arrange the ${rawDevices.length > 1 ? `${rawDevices.length} devices` : 'device'} as per the Device Specification above.`
          : 'Arrange laptop / desktop as per the standard company configuration.',
        'Create official company email ID.',
        'Configure required software and application access.',
        'Provide VPN, repository and other system access as applicable.',
        'Ensure the system is ready before the joining date.',
      ]
    },
    {
      title: '2. HR Team – Employee Induction', items: [
        'Complete joining documentation and formalities.',
        'Explain company policies, procedures and code of conduct.',
        'Provide an overview of employee benefits and leave policies.',
        'Conduct HR induction covering company culture and processes.',
      ]
    },
    {
      title: '3. Reporting Manager / Project Team', items: [
        'Confirm project allocation and responsibilities.',
        'Arrange project-specific access and required tools.',
        'Plan initial training and knowledge transfer.',
        'Assign onboarding buddy, if applicable.',
      ]
    },
  ];

  const status1 = 'Please complete the respective activities before the candidate\'s joining date and update the HR team once your tasks are completed.';
  const status2 = 'Once all the required onboarding activities are completed, HR will update the candidate\'s status to Ready to Join.';
  const thanks = 'Thank you for your cooperation and support in ensuring a smooth onboarding experience.';

  const h = (t: string) =>
    `<h3 style="margin:22px 0 8px;font-size:13px;letter-spacing:.06em;color:#0B2A5B;border-bottom:1px solid #E5E7EB;padding-bottom:4px">${t}</h3>`;

  const html = `
  <div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#111827;max-width:680px">
    <p>Hi Team,</p>
    <p>${esc(intro)}</p>
    <p>${esc(intro2)}</p>
    ${h('EMPLOYEE DETAILS')}
    <ul style="margin:0;padding-left:18px;line-height:1.8">
      ${employeeRows.map(([k, val]) => `<li><strong>${esc(k)}:</strong> ${esc(val)}</li>`).join('')}
    </ul>
    ${h('DEVICE SPECIFICATION (IT TEAM)')}
    ${deviceBlocks.map(b => `
      ${b.title ? `<p style="margin:10px 0 4px"><strong>${esc(b.title)}</strong></p>` : ''}
      <ul style="margin:0;padding-left:18px;line-height:1.8">
        ${b.rows.map(([k, val]) => `<li><strong>${esc(k)}:</strong> ${esc(val)}</li>`).join('')}
      </ul>`).join('')}
    ${contactRows.length ? `${h('HR &amp; SUPPORT CONTACTS')}
    <ul style="margin:0;padding-left:18px;line-height:1.8">
      ${contactRows.map(([k, val]) => `<li><strong>${esc(k)}:</strong> ${esc(val)}</li>`).join('')}
    </ul>` : ''}
    ${h('ONBOARDING REQUIREMENTS')}
    ${requirements.map(r => `
      <p style="margin:14px 0 4px"><strong>${esc(r.title)}</strong></p>
      <ul style="margin:0;padding-left:18px;line-height:1.8">
        ${r.items.map(i => `<li>${esc(i)}</li>`).join('')}
      </ul>`).join('')}
    ${h('ONBOARDING STATUS')}
    <p>${esc(status1)}</p>
    <p>${esc(status2)}</p>
    <p>${esc(thanks)}</p>
    <p style="margin-top:24px">Best Regards,<br/>The SmartHire Team</p>
    ${hrName ? `<p style="color:#6B7280;font-size:12px">Sent via SmartHire by ${esc(hrName)}.</p>` : ''}
  </div>`;

  const bullet = (rows: [string, string][]) => rows.map(([k, val]) => `* ${k}: ${val}`).join('\n');
  const text = [
    'Hi Team,', '',
    intro, '',
    intro2, '',
    'EMPLOYEE DETAILS', bullet(employeeRows), '',
    'DEVICE SPECIFICATION (IT TEAM)',
    ...deviceBlocks.flatMap(b => [...(b.title ? [b.title] : []), bullet(b.rows), '']),
    ...(contactRows.length ? ['HR & SUPPORT CONTACTS', bullet(contactRows), ''] : []),
    'ONBOARDING REQUIREMENTS', '',
    ...requirements.flatMap(r => [r.title, ...r.items.map(i => `* ${i}`), '']),
    'ONBOARDING STATUS',
    status1, '',
    status2, '',
    thanks, '',
    'Best Regards,', 'The SmartHire Team',
    ...(hrName ? ['', `Sent via SmartHire by ${hrName}.`] : []),
  ].join('\n');

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });

    const fromAddress = extractAddress(process.env.SMTP_FROM || process.env.SMTP_USER || '');
    const hrEmail = EMAIL_RE.test(replyTo || '') ? replyTo : undefined;
    // Copy the sending HR user and the HR emails entered in the form (no duplicates, no direct recipients)
    const toSet = new Set(recipients.map(r => r.address.toLowerCase()));
    const cc = Array.from(new Set([hrEmail, ...hrEmails].filter(Boolean).map(e => String(e).toLowerCase())))
      .filter(e => !toSet.has(e));

    const info = await transporter.sendMail({
      from: { name: SENDER_NAME, address: fromAddress },
      to: recipients,
      cc: cc.length ? cc : undefined,   // HR gets a copy
      replyTo: hrEmail,   // "tasks completed" replies go to HR
      subject, text, html,
    });

    return NextResponse.json({ ok: true, messageId: info.messageId, sentTo: recipients.map(r => r.address) });
  } catch (err: any) {
    console.error('[onboarding-setup] SMTP send failed:', err);
    return NextResponse.json({ error: 'Email could not be sent. Please try again.' }, { status: 502 });
  }
}