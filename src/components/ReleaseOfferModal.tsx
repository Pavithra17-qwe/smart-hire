'use client';
import React, { useEffect, useRef, useState } from 'react';
import {
  X, Eye, Send, FileText, AlertCircle, Calendar, ChevronDown, ChevronUp, User, Mail,
  IndianRupee, Briefcase, ShieldCheck, CheckSquare, Plus, Trash2, Upload, Info, Sparkles, Loader2, GraduationCap,
} from 'lucide-react';
import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont, type PDFImage } from 'pdf-lib'; // npm i pdf-lib

/* ───────────────────────── Types ───────────────────────── */

export type ExtraFieldType = 'text' | 'date' | 'number';
export type SectionKey = 'candidate' | 'salary' | 'role' | 'verification' | 'custom';
export type ExtraField = { id: string; section: SectionKey; label: string; type: ExtraFieldType; value: string };

export type ReleaseOfferForm = {
  candidateName: string; totalExperience: string; noticePeriod: string; recruiter: string;
  designation: string; projectClient: string; workLocation: string; workMode: string;
  employmentType: string; joiningDate: string; reportingManager: string; offerExpiryDate: string;
  currentCtc: string; expectedCtc: string; proposedCtc: string; fixed: string; variable: string; otherBenefits: string;
  backgroundCheck: string; roundsCleared: string; finalFeedback: string; recommendation: string;
  // `section` = the card the field was added to (or the HR-entered category name for the custom block)
  extraDetails: { section: string; label: string; type: ExtraFieldType; value: string }[];
  // Only present when "Intern" is selected, so the Experienced Employee payload is unchanged
  offerType?: OfferType;
  intern?: InternDetails & { duration: string; fullAddress: string };
  // Only present when "Experienced Employee" is selected (used on the appointment letter)
  appointment?: AppointmentDetails & { addressLine: string; city: string; state: string; pincode: string; fullAddress: string };
};

export type AppointmentDetails = { reportingManagerDesignation: string; reportingManagerOrg: string };

export type OfferType = 'Experienced Employee' | 'Intern';
export type InternDetails = {
  addressLine: string; city: string; state: string; pincode: string;
  startDate: string; endDate: string; workingHours: string; monthlyStipend: string;
};

/* ───────────────────────── Constants / helpers ───────────────────────── */

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB (Vercel serverless request-body limit is ~4.5 MB)

const BRAND = '#4F46E5';
const BRAND_SOFT = '#EEF0FF';
const BORDER = '#E5E7EB';

const EXPERIENCE_OPTIONS = ['Fresher', '1 year', ...Array.from({ length: 29 }, (_, i) => `${i + 2} years`), '30+ years'];
const DESIGNATION_OPTIONS = ['QA', 'Senior QA', 'Software Engineer', 'Senior Software Engineer', 'Team Lead', 'Project Manager']; // ⚠ edit to match your org
const WORK_MODES = ['Work From Office', 'Hybrid', 'Remote'];
const EMPLOYMENT_TYPES = ['Full-time', 'Contract', 'Intern'];

const SECTION_LABEL: Record<Exclude<SectionKey, 'custom'>, string> = {
  candidate: 'Candidate Details',
  salary: 'Salary Details',
  role: 'Role & Project Details',
  verification: 'Verification Status',
};
const DEFAULT_CATEGORY = 'Additional Details';

const COMPANY_NAME = 'SmartHire'; // ⚠ change to your company name (shown on the generated letter)

const todayISO = () => new Date().toISOString().split('T')[0];
const isoPlusDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().split('T')[0];
const uid = () => Math.random().toString(36).slice(2, 9);

// "12 LPA" -> "12"   (the UI shows LPA as a fixed suffix)
const stripLpa = (s: unknown) => String(s ?? '').replace(/lpa/i, '').trim();
const withLpa = (s: string) => (s.trim() ? `${s.trim()} LPA` : '');

function buildInitial(candidate: any, actorName: string): ReleaseOfferForm {
  const a = candidate?.offerApprovalForm || {};
  const proj = String(candidate?.projectName || '').replace('—', '').trim();
  return {
    candidateName: a.candidateName || candidate?.candidateName || '',
    totalExperience: a.totalExperience || (candidate?.experience ? `${candidate.experience} years` : ''),
    noticePeriod: a.noticePeriod || candidate?.noticePeriod || '',
    recruiter: a.recruiter || actorName || '',
    designation: a.designation || candidate?.candidateDesignation || '',
    projectClient: a.projectClient || proj,
    workLocation: a.workLocationMode || '',
    workMode: 'Work From Office',
    employmentType: a.employmentType || 'Full-time',
    joiningDate: a.joiningDate || '',
    reportingManager: '',
    offerExpiryDate: isoPlusDays(7),
    currentCtc: stripLpa(a.currentCtc || candidate?.currentCtc),
    expectedCtc: stripLpa(a.expectedCtc || candidate?.expectedCtc),
    proposedCtc: stripLpa(a.proposedCtc),
    fixed: stripLpa(a.fixed),
    variable: stripLpa(a.variable),
    otherBenefits: a.otherBenefits || '',
    backgroundCheck: a.backgroundCheck || 'Verified',
    roundsCleared: a.roundsCleared || '',
    finalFeedback: a.finalFeedback || '',
    recommendation: 'Selected',
    extraDetails: [],
  };
}

/* ───────────────────────── PDF generation ───────────────────────── */

const fmtDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso || '';
};

// Standard PDF fonts only support Latin-1, so map common symbols and replace anything else
const pdfSafe = (s: string) =>
  String(s ?? '')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\u20B9/g, 'Rs. ')
    .replace(/[\t\r]/g, ' ')
    .replace(/[^\n\x20-\x7E\xA0-\xFF]/g, '?');

// Builds the offer letter PDF in the browser from the form values
async function buildOfferPdf(f: ReleaseOfferForm, extras: ReleaseOfferForm['extraDetails']): Promise<Blob> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const PW = 595.28, PH = 841.89, M = 56, CW = PW - 2 * M;
  const INK = rgb(0.07, 0.09, 0.15), GREY = rgb(0.42, 0.45, 0.5), BRANDC = rgb(0.31, 0.27, 0.9), SOFT = rgb(0.93, 0.94, 1);

  let page = doc.addPage([PW, PH]);
  let y = PH - M; // distance from the page bottom; moves downwards as we write

  const ensure = (h: number) => {
    if (y - h < M) { page = doc.addPage([PW, PH]); y = PH - M; }
  };

  const wrap = (text: string, font: typeof regular, size: number, width: number): string[] => {
    const out: string[] = [];
    for (const para of pdfSafe(text).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        let w = word;
        // hard-split words that are wider than the column (long URLs, ids)
        while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
          let cut = w.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
          if (line) { out.push(line); line = ''; }
          out.push(w.slice(0, cut)); w = w.slice(cut);
        }
        const test = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(test, size) <= width) line = test;
        else { if (line) out.push(line); line = w; }
      }
      out.push(line);
    }
    return out;
  };

  const paragraph = (text: string, o: { bold?: boolean; size?: number; gap?: number } = {}) => {
    const size = o.size ?? 10.5, lh = size * 1.45, font = o.bold ? bold : regular;
    for (const line of wrap(text, font, size, CW)) {
      ensure(lh);
      y -= lh;
      page.drawText(line, { x: M, y, size, font, color: INK });
    }
    y -= o.gap ?? 8;
  };

  const section = (title: string, rows: [string, string][]) => {
    const list = rows.filter(r => r[1] && r[1].trim());
    if (!list.length) return;
    ensure(30 + wrap(list[0][1], regular, 10, CW - 160).length * 14 + 4); // keep the heading with its first row
    page.drawRectangle({ x: M, y: y - 20, width: CW, height: 22, color: SOFT });
    page.drawText(pdfSafe(title), { x: M + 8, y: y - 14, size: 11, font: bold, color: rgb(0.12, 0.11, 0.29) });
    y -= 30;
    for (const [k, v] of list) {
      const lines = wrap(v, regular, 10, CW - 160);
      ensure(lines.length * 14 + 4);
      page.drawText(pdfSafe(k), { x: M + 8, y: y - 10, size: 10, font: regular, color: GREY });
      lines.forEach((ln, i) => page.drawText(ln, { x: M + 160, y: y - 10 - i * 14, size: 10, font: regular, color: INK }));
      y -= lines.length * 14 + 4;
    }
    y -= 10;
  };

  // Letterhead
  page.drawText(pdfSafe(COMPANY_NAME), { x: M, y: y - 20, size: 20, font: bold, color: BRANDC });
  const dateTxt = `Date: ${fmtDate(todayISO())}`;
  page.drawText(dateTxt, { x: PW - M - regular.widthOfTextAtSize(dateTxt, 10), y: y - 18, size: 10, font: regular, color: GREY });
  y -= 30;
  page.drawLine({ start: { x: M, y }, end: { x: PW - M, y }, thickness: 1.5, color: BRANDC });
  y -= 14;

  paragraph('Offer of Employment', { bold: true, size: 16, gap: 12 });
  paragraph(`Dear ${f.candidateName},`);
  const project = f.projectClient.trim() ? ` for the ${f.projectClient.trim()} project` : '';
  paragraph(
    `We are pleased to offer you the position of ${f.designation} at ${COMPANY_NAME}${project}. ` +
    `Your proposed date of joining is ${fmtDate(f.joiningDate)}. The details of your offer are given below.`,
    { gap: 14 }
  );

  section('Role & Project Details', [
    ['Designation', f.designation],
    ['Project / Client', f.projectClient],
    ['Employment Type', f.employmentType],
    ['Work Location', f.workLocation],
    ['Work Mode', f.workMode],
    ['Reporting Manager', f.reportingManager],
    ['Joining Date', fmtDate(f.joiningDate)],
    ['Notice Period', f.noticePeriod],
  ]);

  section('Compensation', [
    ['Annual CTC', withLpa(f.proposedCtc)],
    ['Fixed Component', withLpa(f.fixed)],
    ['Variable Component', withLpa(f.variable)],
    ['Other Benefits', f.otherBenefits],
  ]);

  // Extra details, grouped by the section/category they were added to
  const groups = new Map<string, [string, string][]>();
  for (const x of extras) {
    const v = x.type === 'date' ? fmtDate(x.value) : x.value;
    groups.set(x.section, [...(groups.get(x.section) || []), [x.label, v]]);
  }
  groups.forEach((rows, title) => section(title, rows));

  paragraph(
    `Please confirm your acceptance of this offer on or before ${fmtDate(f.offerExpiryDate)}. ` +
    `If we do not hear from you by then, this offer will lapse.`
  );
  paragraph('We look forward to welcoming you to the team.', { gap: 18 });
  paragraph('Warm regards,', { gap: 2 });
  paragraph(f.recruiter || 'HR Team', { bold: true, gap: 2 });
  paragraph(COMPANY_NAME);

  // Page numbers
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const t = `Page ${i + 1} of ${pages.length}`;
    p.drawText(t, { x: PW / 2 - regular.widthOfTextAtSize(t, 8) / 2, y: 28, size: 8, font: regular, color: rgb(0.61, 0.64, 0.69) });
  });

  const bytes = await doc.save();
  return new Blob([bytes as any], { type: 'application/pdf' });
}

/* ───────────────────────── Internship offer letter ───────────────────────── */

const INTERN_COMPANY = {
  legalName: 'DesiCrew Solutions Pvt. Ltd.',
  shortName: 'DesiCrew',
  footerName: 'DesiCrew Solutions Pvt Ltd',
  address: '48, 3rd Floor, Block - B, IIT-M Research Park, Kanagam Road, Taramani, Chennai - 600 113.',
  phone: '+91 9043006669',
  cin: 'U74899TN2007PTC063235',
  gst: '33AACCD6419P1ZC',
  email: 'info@desicrew.in',
  website: 'www.desicrew.in',
};
// Put these two files in your project's /public/offer-assets/ folder (PNG or JPG). If missing, a text fallback is used.
const LOGO_URL = '/offer-assets/logo.png';
const SIGNATURE_URL = '/offer-assets/signature.png';
// Optional: just the coloured DesiCrew mark. Used next to the "desicrew" wordmark when logo.png is not present.
const LOGO_ICON_URL = '/offer-assets/logo-icon.png';

// Letterhead brand block: full logo image if present, otherwise [icon] + "desicrew" wordmark + tagline
function drawBrandHeader(
  pg: PDFPage,
  o: { logo: PDFImage | null; icon: PDFImage | null; sans: PDFFont; sansBold: PDFFont; M: number; PH: number }
) {
  const { logo, icon, sans, sansBold, M, PH } = o;
  if (logo) {
    const k = Math.min(190 / logo.width, 44 / logo.height);
    pg.drawImage(logo, { x: M - 6, y: PH - 36 - logo.height * k, width: logo.width * k, height: logo.height * k });
    return;
  }
  let x = M;
  if (icon) {
    const h = 34, w = (icon.width * h) / icon.height; // icon spans the wordmark + tagline height
    pg.drawImage(icon, { x, y: PH - 82, width: w, height: h });
    x += w + 6; // small gap so the icon sits right next to "desicrew"
  }
  pg.drawText('desicrew', { x, y: PH - 68, size: 26, font: sans, color: rgb(0.12, 0.25, 0.55) });
  pg.drawText('People . Process . Technology', { x: x + 2, y: PH - 80, size: 6.5, font: sansBold, color: rgb(0.25, 0.3, 0.38) });
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ordinal = (n: number) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const longDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${ordinal(+m[3])} ${MONTH_NAMES[+m[2] - 1]} ${m[1]}` : iso || '';
};

// Internship length from start/end dates (end date counts as a working day). '' when the dates are missing or reversed.
const calcDuration = (startIso: string, endIso: string): string => {
  const p = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? { y: +m[1], mo: +m[2] - 1, d: +m[3] } : null; };
  const a = p(startIso), b = p(endIso);
  if (!a || !b) return '';
  const s = Date.UTC(a.y, a.mo, a.d), e = Date.UTC(b.y, b.mo, b.d) + 864e5;
  if (e <= s) return '';
  const end = new Date(e);
  let months = (end.getUTCFullYear() - a.y) * 12 + (end.getUTCMonth() - a.mo);
  if (end.getUTCDate() < a.d) months--;
  const days = Math.round((e - Date.UTC(a.y, a.mo + months, a.d)) / 864e5);
  const parts: string[] = [];
  if (months > 0) parts.push(`${months} month${months > 1 ? 's' : ''}`);
  if (days > 0) parts.push(`${days} day${days > 1 ? 's' : ''}`);
  return parts.join(' ');
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''));
const below1000 = (n: number) => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + below100(n % 100) : '') : below100(n));
// Indian numbering: 12,34,567 -> Twelve Lakh Thirty Four Thousand ...
const rupeesInWords = (amount: number): string => {
  let n = Math.floor(amount);
  if (n <= 0) return 'Zero Rupees only';
  const cr = Math.floor(n / 1e7); n %= 1e7;
  const la = Math.floor(n / 1e5); n %= 1e5;
  const th = Math.floor(n / 1e3); n %= 1e3;
  const parts: string[] = [];
  if (cr) parts.push(below1000(cr) + ' Crore');
  if (la) parts.push(below100(la) + ' Lakh');
  if (th) parts.push(below100(th) + ' Thousand');
  if (n) parts.push(below1000(n));
  return `${parts.join(' ')} Rupees only`;
};

// Fetches an image from /public; returns null when it isn't there so the letter still generates
async function loadImageBytes(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url);
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !/image\/(png|jpe?g)/i.test(ct)) return null;
    return new Uint8Array(await r.arrayBuffer());
  } catch { return null; }
}

async function buildInternshipPdf(
  f: ReleaseOfferForm,
  intern: InternDetails,
  duration: string,
  extras: ReleaseOfferForm['extraDetails'],
  assets: { logo?: Uint8Array | null; icon?: Uint8Array | null; signature?: Uint8Array | null } = {}
): Promise<Blob> {
  const C = INTERN_COMPANY;
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const embed = async (bytes?: Uint8Array | null) => {
    if (!bytes) return null;
    try { return bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); } catch { return null; }
  };
  const logo = await embed(assets.logo);
  const icon = await embed(assets.icon);
  const signature = await embed(assets.signature);

  const PW = 595.28, PH = 841.89, M = 60, CW = PW - 2 * M;
  const TOP = PH - 118, BOTTOM = 92;
  const INK = rgb(0.05, 0.05, 0.1), BLUE = rgb(0.13, 0.33, 0.55), SLATE = rgb(0.25, 0.3, 0.38);
  const SIZE = 10.5, LH = 14.5;

  // Letterhead + footer, repeated on every page (as in the reference letter)
  const frame = (pg: ReturnType<typeof doc.addPage>) => {
    drawBrandHeader(pg, { logo, icon, sans, sansBold, M, PH });
    const centre = (t: string, y: number, size: number, font: typeof sans, color = SLATE) =>
      pg.drawText(t, { x: PW / 2 - font.widthOfTextAtSize(t, size) / 2, y, size, font, color });
    centre(C.footerName, 66, 10.5, sansBold, BLUE);
    centre(C.address, 52, 7.5, sans);
    pg.drawLine({ start: { x: M - 10, y: 43 }, end: { x: PW - M + 10, y: 43 }, thickness: 0.6, color: rgb(0.72, 0.82, 0.9) });
    const mid = `CIN : ${C.cin}    GST IN : ${C.gst}`;
    pg.drawText(C.phone, { x: M - 10, y: 30, size: 7, font: sans, color: SLATE });
    centre(mid, 30, 7, sans);
    const right = `${C.email}  |  ${C.website}`;
    pg.drawText(right, { x: PW - M + 10 - sans.widthOfTextAtSize(right, 7), y: 30, size: 7, font: sans, color: SLATE });
  };

  let page = doc.addPage([PW, PH]);
  frame(page);
  let y = TOP;
  const ensure = (h: number) => { if (y - h < BOTTOM) { page = doc.addPage([PW, PH]); frame(page); y = TOP; } };

  // "**bold**" markup -> words. Punctuation touching a bold run ("**Name**,") stays attached to it.
  type Tok = { w: string; b: boolean; glue: boolean };
  type Unit = Tok[];
  const units = (markup: string, forceBold = false): Unit[] => {
    const out: Unit[] = [];
    markup.split('**').forEach((raw, i) => {
      const seg = pdfSafe(raw);
      const words = seg.split(/\s+/).filter(Boolean);
      words.forEach((w, wi) => {
        const glued = wi === 0 && !/^\s/.test(seg) && out.length > 0 && !/\s$/.test(markup.split('**').slice(0, i).join('**'));
        const tok: Tok = { w, b: forceBold || i % 2 === 1, glue: glued };
        if (glued) out[out.length - 1].push(tok); else out.push([tok]);
      });
    });
    return out;
  };
  const tokW = (t: Tok, size: number) => (t.b ? bold : reg).widthOfTextAtSize(t.w, size);
  const unitW = (u: Unit, size: number) => u.reduce((s, t) => s + tokW(t, size), 0);

  const layout = (us: Unit[], width: number, size: number): Unit[][] => {
    const lines: Unit[][] = []; let cur: Unit[] = []; let curW = 0;
    const space = reg.widthOfTextAtSize(' ', size);
    for (const u of us) {
      const w = unitW(u, size);
      if (cur.length && curW + space + w > width) { lines.push(cur); cur = [u]; curW = w; }
      else { curW += (cur.length ? space : 0) + w; cur.push(u); }
    }
    if (cur.length) lines.push(cur);
    return lines;
  };

  // Justified paragraph like the reference; the last line stays left-aligned
  const para = (markup: string, o: { gap?: number; justify?: boolean; allBold?: boolean; size?: number } = {}) => {
    const size = o.size ?? SIZE;
    const lines = layout(units(markup, !!o.allBold), CW, size);
    const space = reg.widthOfTextAtSize(' ', size);
    lines.forEach((line, li) => {
      ensure(LH);
      y -= LH;
      const natural = line.reduce((s, u) => s + unitW(u, size), 0) + space * (line.length - 1);
      const extra = o.justify !== false && li < lines.length - 1 && line.length > 1 ? (CW - natural) / (line.length - 1) : 0;
      let x = M;
      for (const u of line) {
        for (const t of u) { page.drawText(t.w, { x, y, size, font: t.b ? bold : reg, color: INK }); x += tokW(t, size); }
        x += space + extra;
      }
    });
    y -= o.gap ?? 10;
  };

  const joinName = f.candidateName;
  const cityLine = [intern.city, intern.state].filter(Boolean).join(', ') + (intern.pincode ? ` - ${intern.pincode}` : '');

  // Date + recipient block
  para(`**${longDate(todayISO())}**`, { justify: false, gap: 16 });
  para(`**${joinName}**`, { justify: false, gap: 0 });
  para(`**${intern.addressLine.trim().replace(/,?$/, ',')}**`, { justify: false, gap: 0 });
  para(`**${cityLine}**`, { justify: false, gap: 14 });

  // Title
  const title = 'LETTER OF INTERNSHIP';
  ensure(30);
  y -= 14;
  const tw = bold.widthOfTextAtSize(title, 11.5);
  page.drawText(title, { x: PW / 2 - tw / 2, y, size: 11.5, font: bold, color: INK });
  page.drawLine({ start: { x: PW / 2 - tw / 2, y: y - 2 }, end: { x: PW / 2 + tw / 2, y: y - 2 }, thickness: 0.8, color: INK });
  y -= 12;

  para(`Dear **${joinName}**,`, { justify: false, gap: 12 });

  const role = f.designation ? ` as **${f.designation}**` : '';
  const dept = f.projectClient && f.projectClient.trim() ? ` in the **${f.projectClient.trim()}** department/project` : '';
  para(
    `We are happy to offer you an Internship with ${C.legalName}${role}${dept} and welcome you on board. ` +
    `This Internship shall provide you an opportunity to first understand the systems and operations followed by our organization. ` +
    `The Internship is subject to the following terms and conditions:`
  );

  const stipendNum = Number(intern.monthlyStipend) || 0;
  const stipend = `Rs ${stipendNum.toLocaleString('en-IN')}/- (${rupeesInWords(stipendNum)}) per month.`;

  const clauses = [
    `1.  The period of internship will be from **${longDate(intern.startDate)}** to **${longDate(intern.endDate)}**, for **${duration}**.`,
    `2.  The Intern shall abide by the rules and regulations of ${C.legalName} in all matters of conduct and discipline and safety and carry out all lawful orders of the superiors in the establishment.`,
    `3.  It shall not be obligatory on the part of the employer to offer any employment to the Intern on completion of the period of training in Establishment.`,
    `4.  It is unequivocally stated that your status in Establishment shall be that of an Intern and at no point of time can you be treated as an employee of Establishment and even if you are selected as an employee through a parallel recruitment process, if any, your period of training under this contract shall be of no consequence for reckoning your period of service at Establishment.`,
    `5.  The Intern shall learn his/her subject field conscientiously and diligently and shall undertake field visits to the project sites as and when necessary. The Intern shall be reimbursed for the cost of conveyance on production of bills/vouchers subject to ceilings laid down by the company.`,
    `6.  The Training contract can be terminated without any compensation payable to the intern: -`,
    `a)  If he/she secures gainful employment (on production of copy of the appointment order).`,
    `b)  If he/she is unable to continue training on medical grounds (on production of a certificate to this effect from a Medical Officer not below the rank of Civil Surgeon).`,
    `c)  If he/she is on uninformed leave for over 5 consecutive days.`,
    `7.  You will be paid a monthly stipend of **${stipend}**`,
    `8.  Interns are expected to be available and participate in the training activities as per the schedule of the department to which they are assigned for the duration of their internship. Your working hours / time period shall be **${intern.workingHours.trim()}**. Interns may avail up to one (1) day of approved absence for each completed month of internship, subject to prior approval.`,
    `9.  It is reiterated that the Establishment does not give any guarantee and will not be bound to employ the Intern after his/her training is over, notwithstanding any representations made or statements issued by the Establishment. However, without prejudice to the generality of this clause, the case of the Intern for employment would be considered along with other qualified applicants and in the event of the Intern being found more suitable than others, he/she will be given preference in selection.`,
    `10.  You shall report on the date of joining **${longDate(f.joiningDate)}**. In your absence, this contract shall be automatically rescinded.`,
  ];
  clauses.forEach(c => para(c));

  // Anything HR added under "Add Field" that should reach the candidate
  if (extras.length) {
    const groups = new Map<string, [string, string][]>();
    for (const x of extras) groups.set(x.section, [...(groups.get(x.section) || []), [x.label, x.type === 'date' ? longDate(x.value) : x.value]]);
    groups.forEach((rows, name) => {
      para(`**${name}:**`, { justify: false, gap: 3 });
      rows.forEach(([k, v]) => para(`${k}: **${v}**`, { justify: false, gap: 3 }));
      y -= 7;
    });
  }

  para(`We, at ${C.shortName}, exhort you to utilize this opportunity to upgrade your skills.`);
  para(`Kindly affix your signature in the duplicate copy of this letter as token of your acceptance of the above contract.`, { gap: 16 });
  para('Good Luck.', { justify: false, gap: 12 });
  ensure(90);
  para('Authorized signatory', { justify: false, gap: 6 });
  if (signature) {
    const h = 46, w = Math.min((signature.width * h) / signature.height, 170);
    page.drawImage(signature, { x: M, y: y - h, width: w, height: (signature.height * w) / signature.width });
    y -= h + 6;
  }

  return new Blob([(await doc.save()) as any], { type: 'application/pdf' });
}

/* ───────────────────────── Appointment letter (Experienced Employee) ───────────────────────── */

// "2026-09-08" -> "September 8, 2026"
const usDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${MONTH_NAMES[+m[2] - 1]} ${+m[3]}, ${m[1]}` : iso || '';
};

async function buildAppointmentPdf(
  f: ReleaseOfferForm,
  addr: Pick<InternDetails, 'addressLine' | 'city' | 'state' | 'pincode'>,
  appt: AppointmentDetails,
  extras: ReleaseOfferForm['extraDetails'],
  assets: { logo?: Uint8Array | null; icon?: Uint8Array | null; signature?: Uint8Array | null } = {}
): Promise<Blob> {
  const C = INTERN_COMPANY;
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const embed = async (bytes?: Uint8Array | null) => {
    if (!bytes) return null;
    try { return bytes[0] === 0x89 ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); } catch { return null; }
  };
  const logo = await embed(assets.logo);
  const icon = await embed(assets.icon);
  const signature = await embed(assets.signature);

  const PW = 595.28, PH = 841.89, M = 60, CW = PW - 2 * M;
  const TOP = PH - 118, BOTTOM = 92;
  const INK = rgb(0.05, 0.05, 0.1), BLUE = rgb(0.13, 0.33, 0.55), SLATE = rgb(0.25, 0.3, 0.38);
  const SIZE = 10.5, LH = 14.5;

  // Letterhead + footer on every page (same as the internship letter)
  const frame = (pg: ReturnType<typeof doc.addPage>) => {
    drawBrandHeader(pg, { logo, icon, sans, sansBold, M, PH });
    const centre = (t: string, y: number, size: number, font: typeof sans, color = SLATE) =>
      pg.drawText(t, { x: PW / 2 - font.widthOfTextAtSize(t, size) / 2, y, size, font, color });
    centre(C.footerName, 66, 10.5, sansBold, BLUE);
    centre(C.address, 52, 7.5, sans);
    pg.drawLine({ start: { x: M - 10, y: 43 }, end: { x: PW - M + 10, y: 43 }, thickness: 0.6, color: rgb(0.72, 0.82, 0.9) });
    const mid = `CIN : ${C.cin}    GST IN : ${C.gst}`;
    pg.drawText(C.phone, { x: M - 10, y: 30, size: 7, font: sans, color: SLATE });
    centre(mid, 30, 7, sans);
    const right = `${C.email}  |  ${C.website}`;
    pg.drawText(right, { x: PW - M + 10 - sans.widthOfTextAtSize(right, 7), y: 30, size: 7, font: sans, color: SLATE });
  };

  let page = doc.addPage([PW, PH]);
  frame(page);
  let y = TOP;
  const newPage = () => { page = doc.addPage([PW, PH]); frame(page); y = TOP; };
  const ensure = (h: number) => { if (y - h < BOTTOM) newPage(); };

  // "**bold**" markup -> words (same rules as the internship letter)
  type Tok = { w: string; b: boolean; glue: boolean };
  type Unit = Tok[];
  const units = (markup: string): Unit[] => {
    const out: Unit[] = [];
    markup.split('**').forEach((raw, i) => {
      const seg = pdfSafe(raw);
      seg.split(/\s+/).filter(Boolean).forEach((w, wi) => {
        const glued = wi === 0 && !/^\s/.test(seg) && out.length > 0 && !/\s$/.test(markup.split('**').slice(0, i).join('**'));
        const tok: Tok = { w, b: i % 2 === 1, glue: glued };
        if (glued) out[out.length - 1].push(tok); else out.push([tok]);
      });
    });
    return out;
  };
  const tokW = (t: Tok, size: number) => (t.b ? bold : reg).widthOfTextAtSize(t.w, size);
  const unitW = (u: Unit, size: number) => u.reduce((s, t) => s + tokW(t, size), 0);
  const layout = (us: Unit[], width: number, size: number): Unit[][] => {
    const lines: Unit[][] = []; let cur: Unit[] = []; let curW = 0;
    const space = reg.widthOfTextAtSize(' ', size);
    for (const u of us) {
      const w = unitW(u, size);
      if (cur.length && curW + space + w > width) { lines.push(cur); cur = [u]; curW = w; }
      else { curW += (cur.length ? space : 0) + w; cur.push(u); }
    }
    if (cur.length) lines.push(cur);
    return lines;
  };
  const drawUnits = (line: Unit[], x: number, yy: number, extra = 0) => {
    const space = reg.widthOfTextAtSize(' ', SIZE);
    for (const u of line) {
      for (const t of u) { page.drawText(t.w, { x, y: yy, size: SIZE, font: t.b ? bold : reg, color: INK }); x += tokW(t, SIZE); }
      x += space + extra;
    }
  };

  const para = (markup: string, o: { gap?: number; justify?: boolean } = {}) => {
    const lines = layout(units(markup), CW, SIZE);
    const space = reg.widthOfTextAtSize(' ', SIZE);
    lines.forEach((line, li) => {
      ensure(LH);
      y -= LH;
      const natural = line.reduce((s, u) => s + unitW(u, SIZE), 0) + space * (line.length - 1);
      const extra = o.justify !== false && li < lines.length - 1 && line.length > 1 ? (CW - natural) / (line.length - 1) : 0;
      drawUnits(line, M, y, extra);
    });
    y -= o.gap ?? 10;
  };

  // Centred, bold, underlined heading
  const heading = (t: string) => {
    ensure(30);
    y -= 14;
    const w = bold.widthOfTextAtSize(t, 11.5);
    page.drawText(t, { x: PW / 2 - w / 2, y, size: 11.5, font: bold, color: INK });
    page.drawLine({ start: { x: PW / 2 - w / 2, y: y - 2 }, end: { x: PW / 2 + w / 2, y: y - 2 }, thickness: 0.8, color: INK });
    y -= 14;
  };

  const name = f.candidateName;
  const cityLine = [addr.city, addr.state].filter(Boolean).join(', ') + (addr.pincode ? ` - ${addr.pincode}` : '');
  const reportsTo = [f.reportingManager, appt.reportingManagerDesignation, appt.reportingManagerOrg].map(s => s.trim()).filter(Boolean).join(', ');

  // Date (right-aligned) + "To," block
  const dateTxt = pdfSafe(usDate(todayISO()));
  y -= LH;
  page.drawText(dateTxt, { x: PW - M - reg.widthOfTextAtSize(dateTxt, SIZE), y, size: SIZE, font: reg, color: INK });
  y -= 12;
  para('To,', { justify: false, gap: 2 });
  para(`**${name}**`, { justify: false, gap: 0 });
  para(`**${addr.addressLine.trim().replace(/,?$/, ',')}**`, { justify: false, gap: 0 });
  para(`**${cityLine}**`, { justify: false, gap: 10 });

  heading('Sub: Letter of Appointment');

  para(`Dear **${name}**,`, { justify: false, gap: 8 });
  para(
    `We are pleased to offer you an appointment with ${C.legalName} and take great pleasure in welcoming you into the ${C.shortName} family. ` +
    (f.joiningDate
      ? `Your commencement would be in effect from **${longDate(f.joiningDate)}**, on the following terms and conditions:`
      : `Your appointment is subject to the following terms and conditions:`)
  );

  const clauses = [
    `1.  You shall be employed with our organization as **${f.designation}**.`,
    `2.  You will be assigned to the **${f.workLocation.trim()}** office or any other location based on business requirements${reportsTo ? ` and will report to **${reportsTo}**` : ''}.`,
    `3.  The details on your compensation have been provided in Annex 1.`,
    `4.  You will be on probation for up to 6 months. Upon successful completion of probation, which is purely the decision of the management, your confirmation will be issued in writing. In the absence of such a letter, you shall not be deemed as confirmed. You will then be entitled to all other benefits that are available in the company specific to your role/level.`,
    `5.  You will be required to travel to project locations from time to time for reviews or for conducting training or any other purpose.`,
    `6.  As an employee of ${C.shortName}, you shall work exclusively for the company and will not accept any other employment/consultancy/position without the written permission from the Directors of ${C.legalName.replace('Pvt. Ltd.', 'Private Limited')}.`,
    `7.  You are expected to maintain high standards of conduct and excellence in your assignments. You shall discharge your duties and responsibilities faithfully and to the best of your ability and talent.`,
    `8.  Unauthorized absence will lead to discontinuance of service and will be treated on par with disciplinary cases and action as deemed necessary will be taken by the company.`,
    `9.  During probation, 30 days' notice to be served by either party.`,
    `10.  Post confirmation, if you wish to discontinue your services, you'd have to serve a notice period of three months or pay equivalent to three months' salary. In case the Company terminates your services, the company will give a three-month notice or pay equivalent to three months. No notice is necessary in the event of termination by the company on account of misconduct. After you leave the company, you will be bound by our non-poach, non-compete provisions, which include non-poaching of ${C.shortName}'s clients and staff for two years after your departure.`,
    `11.  You will be asked to sign a detailed Non-Disclosure Agreement (NDA) with the Company and its clients on the day of joining pertaining to trade secrets and proprietary information and processes as they may exist from time to time, are valuable, special and unique assets of the company's business. The NDA will refer to concepts and details of projects currently under consideration of the company.`,
    `12.  The appointment is based on the information provided by you, to us in your application/personal data and otherwise and will be considered null and void if a material error is discovered therein at any time, and your employment shall be terminated without any notice or salary in lieu thereof.`,
    `13.  This letter and its continuity will be subjected to the receipt of a satisfactory verification report from your previous employers/references in your resume.`,
  ];
  clauses.forEach(c => para(c));

  para(
    `We wish you all the very best and a hearty welcome to our company. Please sign and return a copy of this letter ` +
    `to the management as an acknowledgement of your agreement to the terms mentioned above.`,
    { gap: 10 }
  );

  // Signature, "Authorized signatory", acceptance block (kept together on one page)
  ensure(175);
  if (signature) {
    const h = 46, w = Math.min((signature.width * h) / signature.height, 170);
    page.drawImage(signature, { x: M, y: y - h, width: w, height: (signature.height * w) / signature.width });
    y -= h + 6;
  } else {
    y -= 40;
  }
  page.drawLine({ start: { x: M, y }, end: { x: M + 130, y }, thickness: 0.6, color: INK });
  para('Authorized signatory', { justify: false, gap: 30 });
  page.drawLine({ start: { x: M, y }, end: { x: M + 330, y }, thickness: 0.6, color: INK });
  y -= 4;
  para('I hereby accept the above-mentioned terms and conditions.', { justify: false, gap: 36 });
  y -= LH;
  page.drawText('Signature:', { x: M, y, size: SIZE, font: bold, color: INK });
  page.drawText('Date:', { x: M + 150, y, size: SIZE, font: bold, color: INK });
  page.drawText('Date of joining:', { x: M + 260, y, size: SIZE, font: bold, color: INK });

  // Annex 1: compensation (+ any extra fields HR added), as bordered two-column tables
  newPage();
  heading('Annex 1 - Compensation Details');
  para(`Name: **${name}**`, { justify: false, gap: 2 });
  para(`Designation: **${f.designation}**`, { justify: false, gap: 14 });

  const table = (title: string, rows: [string, string][]) => {
    const list = rows.filter(r => r[1] && r[1].trim());
    if (!list.length) return;
    ensure(LH + 40);
    para(`**${title}**`, { justify: false, gap: 6 });
    const KW = 190, PAD = 6;
    for (const [k, v] of list) {
      const kl = layout(units(`**${k}**`), KW - 2 * PAD, SIZE);
      const vl = layout(units(v), CW - KW - 2 * PAD, SIZE);
      const h = Math.max(kl.length, vl.length) * LH + 2 * PAD - 4;
      ensure(h);
      page.drawRectangle({ x: M, y: y - h, width: CW, height: h, borderColor: rgb(0.6, 0.63, 0.68), borderWidth: 0.6 });
      page.drawLine({ start: { x: M + KW, y }, end: { x: M + KW, y: y - h }, thickness: 0.6, color: rgb(0.6, 0.63, 0.68) });
      kl.forEach((ln, i) => drawUnits(ln, M + PAD, y - PAD - 8 - i * LH));
      vl.forEach((ln, i) => drawUnits(ln, M + KW + PAD, y - PAD - 8 - i * LH));
      y -= h;
    }
    y -= 16;
  };

  table('Compensation', [
    ['Annual CTC', withLpa(f.proposedCtc)],
    ['Fixed Component', withLpa(f.fixed)],
    ['Variable Component', withLpa(f.variable)],
    ['Other Benefits', f.otherBenefits],
  ]);

  const groups = new Map<string, [string, string][]>();
  for (const x of extras) groups.set(x.section, [...(groups.get(x.section) || []), [x.label, x.type === 'date' ? longDate(x.value) : x.value]]);
  groups.forEach((rows, title) => table(title, rows));

  return new Blob([(await doc.save()) as any], { type: 'application/pdf' });
}

const initialOfferType = (candidate: any): OfferType =>
  candidate?.offerApprovalForm?.employmentType === 'Intern' ? 'Intern' : 'Experienced Employee';

// Address is read from the candidate record if it exists; HR can still edit every part of it.
function buildInternInitial(candidate: any): InternDetails {
  const saved = candidate?.offerApprovalForm?.intern || candidate?.offerApprovalForm?.appointment || {};
  const addrObj = candidate?.address && typeof candidate.address === 'object' ? candidate.address : null;
  const sources = [candidate?.candidateDocDetails?.address, addrObj, candidate, candidate?.personalDetails, candidate?.personal, candidate?.submittedDetails, candidate?.candidateSubmittedDetails, candidate?.employee].filter(Boolean); // ← changed
  const pick = (...keys: string[]) => {
    for (const src of sources) for (const k of keys) { const v = src?.[k]; if (typeof v === 'string' && v.trim()) return v.trim(); }
    return '';
  };
  return {
    addressLine: saved.addressLine || pick('addressLine', 'addressLine1', 'line1', 'address', 'currentAddress', 'permanentAddress', 'street'),
    city: saved.city || pick('city', 'town'),
    state: saved.state || pick('state'),
    pincode: saved.pincode || pick('pincode', 'pinCode', 'pin', 'postalCode', 'zip', 'zipCode'), // ← changed
    startDate: saved.startDate || '',
    endDate: saved.endDate || '',
    workingHours: saved.workingHours || '',
    monthlyStipend: String(saved.monthlyStipend || '').replace(/[^0-9.]/g, ''),
  };
}

function buildAppointmentInitial(candidate: any): AppointmentDetails {
  const saved = candidate?.offerApprovalForm?.appointment || {};
  return {
    reportingManagerDesignation: saved.reportingManagerDesignation || '',
    reportingManagerOrg: saved.reportingManagerOrg || '',
  };
}

/* ───────────────────────── Styles ───────────────────────── */

const inp: React.CSSProperties = {
  width: '100%', height: 38, border: `1px solid ${BORDER}`, borderRadius: 8, padding: '0 12px',
  fontSize: 13, background: 'white', color: '#111827', boxSizing: 'border-box', outline: 'none',
};
const inpRO: React.CSSProperties = { ...inp, background: '#F3F4F6', color: '#374151' };
const lab: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: '#374151', margin: '0 0 5px' };
const card: React.CSSProperties = { border: `1px solid ${BORDER}`, borderRadius: 12, overflow: 'hidden', background: 'white' };
const cardHead: React.CSSProperties = {
  padding: '9px 14px', background: BRAND_SOFT, fontWeight: 700, fontSize: 14, color: '#1E1B4B',
  borderBottom: `1px solid ${BORDER}`, display: 'flex', alignItems: 'center', gap: 8,
};
const grid2: React.CSSProperties = { padding: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 };
const iconBtn: React.CSSProperties = { background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'inline-flex' };
const addFieldBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid #6366F1', color: BRAND,
  background: 'white', borderRadius: 8, padding: '7px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
};

/* ───────────────────────── Small building blocks ───────────────────────── */

const Field: React.FC<{ label: string; req?: boolean; error?: string; children: React.ReactNode }> = ({ label, req, error, children }) => (
  <div style={{ minWidth: 0 }}>
    <p style={lab}>{label}{req && <span style={{ color: '#DC2626' }}> *</span>}</p>
    {children}
    {error && <p style={{ color: '#DC2626', fontSize: 11, margin: '4px 0 0', display: 'flex', alignItems: 'center', gap: 4 }}><AlertCircle className="h-3 w-3" />{error}</p>}
  </div>
);

// Native <select> with a custom chevron
const SelectBox: React.FC<{
  value: string; options: string[]; onChange: (v: string) => void; style?: React.CSSProperties;
}> = ({ value, options, onChange, style }) => {
  const opts = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <div style={{ position: 'relative', ...style }}>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{ ...inp, appearance: 'none', WebkitAppearance: 'none', paddingRight: 32, cursor: 'pointer' }}
      >
        {!value && <option value="">Select</option>}
        {opts.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      <ChevronDown className="h-4 w-4" style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: '#111827', pointerEvents: 'none' }} />
    </div>
  );
};

// Read-only box with leading icon
const ReadOnlyIcon: React.FC<{ value: string; icon: React.ReactNode }> = ({ value, icon }) => (
  <div style={{ ...inpRO, display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
    <span style={{ color: '#6B7280', display: 'inline-flex' }}>{icon}</span>
    <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value || '—'}</span>
  </div>
);

// Number input with a fixed suffix (e.g. LPA)
const SuffixInput: React.FC<{ value: string; onChange: (v: string) => void; suffix: string; placeholder?: string }> = ({ value, onChange, suffix, placeholder }) => (
  <div style={{ display: 'flex', border: `1px solid ${BORDER}`, borderRadius: 8, overflow: 'hidden', background: 'white', height: 38 }}>
    <input
      inputMode="decimal"
      value={value}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value.replace(/[^0-9.]/g, ''))}
      style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', padding: '0 12px', fontSize: 13, background: 'transparent' }}
    />
    <span style={{ display: 'flex', alignItems: 'center', padding: '0 10px', fontSize: 11, fontWeight: 600, color: '#6B7280', background: '#F9FAFB', borderLeft: `1px solid ${BORDER}` }}>{suffix}</span>
  </div>
);

// Date input with leading calendar icon
const DateField: React.FC<{ value: string; min?: string; onChange: (v: string) => void }> = ({ value, min, onChange }) => (
  <div style={{ position: 'relative' }}>
    <Calendar className="h-4 w-4" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#6B7280', pointerEvents: 'none' }} />
    <input type="date" value={value} min={min} onChange={e => onChange(e.target.value)} style={{ ...inp, paddingLeft: 34 }} />
  </div>
);

// Custom rows (field name / type / value) used inside every card
const ExtraRows: React.FC<{
  items: ExtraField[]; wide?: boolean; minDate: string;
  onPatch: (id: string, patch: Partial<ExtraField>) => void;
  onRemove: (id: string) => void;
}> = ({ items, wide, minDate, onPatch, onRemove }) => {
  if (!items.length) return null;

  const valueInput = (x: ExtraField) =>
    x.type === 'date' ? (
      <DateField value={x.value} min={minDate} onChange={v => onPatch(x.id, { value: v })} />
    ) : (
      <input
        style={inp}
        type={x.type === 'number' ? 'number' : 'text'}
        value={x.value}
        placeholder="Value"
        onChange={e => onPatch(x.id, { value: e.target.value })}
      />
    );

  const typeSelect = (x: ExtraField) => (
    <SelectBox
      value={x.type === 'text' ? 'Text' : x.type === 'date' ? 'Date' : 'Number'}
      options={['Text', 'Date', 'Number']}
      onChange={v => onPatch(x.id, { type: v.toLowerCase() as ExtraFieldType, value: '' })}
    />
  );

  const trash = (x: ExtraField) => (
    <button type="button" onClick={() => onRemove(x.id)} aria-label="Remove field" style={iconBtn}>
      <Trash2 className="h-4 w-4" style={{ color: '#DC2626' }} />
    </button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {items.map(x =>
        wide ? (
          <div key={x.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 160px minmax(0,1.6fr) 28px', gap: 12, alignItems: 'center' }}>
            <input style={inp} value={x.label} placeholder="Field name" onChange={e => onPatch(x.id, { label: e.target.value })} />
            {typeSelect(x)}
            {valueInput(x)}
            {trash(x)}
          </div>
        ) : (
          <div key={x.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 110px 28px', gap: 8, alignItems: 'center', paddingTop: 10, borderTop: `1px dashed ${BORDER}` }}>
            <input style={inp} value={x.label} placeholder="Field name" onChange={e => onPatch(x.id, { label: e.target.value })} />
            {typeSelect(x)}
            {trash(x)}
            <div style={{ gridColumn: '1 / 3' }}>{valueInput(x)}</div>
          </div>
        )
      )}
    </div>
  );
};

/* ───────────────────────── Modal ───────────────────────── */

const ReleaseOfferModal: React.FC<{
  open: boolean; candidate: any; actorName: string;
  onClose: () => void;
  onSubmit: (form: ReleaseOfferForm, file: File) => Promise<void>;
}> = ({ open, candidate, actorName, onClose, onSubmit }) => {
  const [f, setF] = useState<ReleaseOfferForm>(() => buildInitial(candidate, actorName));
  const [extras, setExtras] = useState<ExtraField[]>([]);
  const [categoryName, setCategoryName] = useState('');
  const [extrasOpen, setExtrasOpen] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [fileSource, setFileSource] = useState<'generated' | 'uploaded' | null>(null);
  const [genKey, setGenKey] = useState('');
  const [offerType, setOfferType] = useState<OfferType>(() => initialOfferType(candidate));
  const [intern, setIntern] = useState<InternDetails>(() => buildInternInitial(candidate)); // address fields are shared with the Experienced form
  const [appt, setAppt] = useState<AppointmentDetails>(() => buildAppointmentInitial(candidate));
  const [fe, setFe] = useState<Record<string, string>>({}); // inline (next-to-field) validation messages
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      const t = initialOfferType(candidate);
      const initF = buildInitial(candidate, actorName);
      setF(t === 'Intern' ? { ...initF, employmentType: 'Intern' } : initF);
      setOfferType(t); setIntern(buildInternInitial(candidate)); setAppt(buildAppointmentInitial(candidate)); setFe({});
      setExtras([]); setCategoryName(''); setExtrasOpen(true);
      setFile(null); setFileSource(null); setGenKey(''); setErr(''); setBusy(false); setGenerating(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const up = (k: keyof ReleaseOfferForm) => (v: string) => { setF(p => ({ ...p, [k]: v })); setErr(''); };
  const upInput = (k: keyof ReleaseOfferForm) => (e: React.ChangeEvent<HTMLInputElement>) => up(k)(e.target.value);

  const isIntern = offerType === 'Intern';
  const clearFe = (k: string) => setFe(p => { if (!p[k]) return p; const n = { ...p }; delete n[k]; return n; });
  const upI = (k: keyof InternDetails) => (v: string) => { setIntern(p => ({ ...p, [k]: v })); clearFe(k); if (k === 'startDate' || k === 'endDate') clearFe('duration'); setErr(''); };
  const upA = (k: keyof AppointmentDetails) => (v: string) => { setAppt(p => ({ ...p, [k]: v })); clearFe(k); setErr(''); };
  const switchType = (t: OfferType) => {
    setOfferType(t); setFe({}); setErr('');
    setF(p => ({ ...p, employmentType: t === 'Intern' ? 'Intern' : (p.employmentType === 'Intern' ? 'Full-time' : p.employmentType) }));
  };
  const internDuration = calcDuration(intern.startDate, intern.endDate); // auto-calculated, shown read-only
  const addressPrefilled = !!buildInternInitial(candidate).addressLine && intern.addressLine === buildInternInitial(candidate).addressLine;

  const addExtra = (section: SectionKey) => {
    setExtras(p => [...p, { id: uid(), section, label: '', type: 'text', value: '' }]);
    if (section === 'custom') setExtrasOpen(true);
  };
  const patchExtra = (id: string, patch: Partial<ExtraField>) => {
    setExtras(p => p.map(x => (x.id === id ? { ...x, ...patch } : x)));
    setErr('');
  };
  const removeExtra = (id: string) => setExtras(p => p.filter(x => x.id !== id));
  const rowsOf = (s: SectionKey) => extras.filter(x => x.section === s);

  const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    if (picked.type !== 'application/pdf') { setErr('Offer letter must be a PDF file.'); return; }
    if (picked.size > MAX_BYTES) { setErr('Offer letter must be 4 MB or smaller.'); return; }
    setErr(''); setFile(picked); setFileSource('uploaded');
  };

  const preview = () => { if (file) window.open(URL.createObjectURL(file), '_blank'); };

  // Shared validation (used by both Generate Offer and Send Offer)
  const validate = (): { error?: string; extraDetails: ReleaseOfferForm['extraDetails'] } => {
    const fail = (error: string) => ({ error, extraDetails: [] as ReleaseOfferForm['extraDetails'] });
    const today = todayISO();

    // Internship-only rules: every message is shown next to its field
    const e: Record<string, string> = {};
    // "To" address: needed on both the internship and the appointment letter
    if (!intern.addressLine.trim()) e.addressLine = 'Address is required.';
    if (!intern.city.trim()) e.city = 'City is required.';
    if (!intern.state.trim()) e.state = 'State is required.';
    if (!intern.pincode.trim()) e.pincode = 'Pincode is required.';
    else if (!/^\d{6}$/.test(intern.pincode.trim())) e.pincode = 'Enter a valid 6-digit pincode.';
    if (!isIntern) {
      if (!f.reportingManager.trim()) e.reportingManager = 'Reporting manager is required.';
      if (!appt.reportingManagerDesignation.trim()) e.reportingManagerDesignation = 'Reporting manager designation is required.';
    }
    if (isIntern) {
      if (!intern.startDate) e.startDate = 'Start date is required.';
      if (!intern.endDate) e.endDate = 'End date is required.';
      else if (intern.startDate && intern.endDate < intern.startDate) e.endDate = 'End date cannot be earlier than the start date.';
      if (!internDuration) e.duration = 'Duration is required (set valid start and end dates).';
      if (!intern.workingHours.trim()) e.workingHours = 'Working hours / time period is required.';
      if (!(Number(intern.monthlyStipend) > 0)) e.monthlyStipend = 'Monthly stipend is required.';
      if (!f.joiningDate) e.joiningDate = 'Date of joining is required.';
      else if (intern.startDate && intern.endDate && !e.endDate && (f.joiningDate < intern.startDate || f.joiningDate > intern.endDate))
        e.joiningDate = 'Date of joining must fall within the internship period.';
    }
    setFe(e);

    if (!f.candidateName.trim()) return fail('Candidate name is required.');
    if (!f.totalExperience.trim()) return fail('Total experience is required.');
    if (!f.noticePeriod.trim()) return fail('Notice period is required.');
    if (!f.designation.trim()) return fail('Designation is required.');
    if (!f.workLocation.trim()) return fail('Work location is required.');
    if (!f.workMode) return fail('Work mode is required.');
    if (!f.offerExpiryDate || f.offerExpiryDate < today) return fail('Offer response deadline must be today or later.');
    if (Object.keys(e).length) return fail(`Please complete the highlighted ${isIntern ? 'internship' : 'appointment letter'} fields.`);

    // Extra rows: a value without a label is an error; fully empty rows are ignored
    const extraDetails: ReleaseOfferForm['extraDetails'] = [];
    for (const x of extras) {
      const label = x.label.trim(); const value = x.value.trim();
      if (!label && !value) continue;
      if (!label) return fail('Each extra detail needs a field name.');
      if (!value) return fail(`Enter a value for "${label}" or remove the row.`);
      let section: string;
      if (x.section === 'custom') {
        section = categoryName.trim();
        if (!section) return fail('Enter a category name for your additional fields.');
      } else {
        section = SECTION_LABEL[x.section];
      }
      extraDetails.push({ section, label, type: x.type, value });
    }
    return { extraDetails };
  };

  // Snapshot of everything that goes into the letter, to detect edits made after generating
  const snapshot = JSON.stringify([f, extras, categoryName, offerType, intern, appt]);
  const isStale = fileSource === 'generated' && !!file && genKey !== snapshot;

  const generate = async () => {
    const v = validate();
    if (v.error) return setErr(v.error);
    setGenerating(true); setErr('');
    try {
      const [logo, icon, signature] = await Promise.all([
        loadImageBytes(LOGO_URL), loadImageBytes(LOGO_ICON_URL), loadImageBytes(SIGNATURE_URL),
      ]);
      const assets = { logo, icon, signature };
      const blob = isIntern
        ? await buildInternshipPdf(f, intern, internDuration, v.extraDetails, assets)
        : await buildAppointmentPdf(f, intern, appt, v.extraDetails, assets);
      if (blob.size > MAX_BYTES) throw new Error('Generated offer letter is larger than 4 MB.');
      const safeName = f.candidateName.trim().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'Candidate';
      setFile(new File([blob], `${isIntern ? 'Internship_Offer_Letter' : 'Appointment_Letter'}_${safeName}.pdf`, { type: 'application/pdf' }));
      setFileSource('generated');
      setGenKey(snapshot);
      if (fileRef.current) fileRef.current.value = '';
    } catch (e: any) {
      setErr(e?.message || 'Could not generate the offer letter.');
    } finally {
      setGenerating(false);
    }
  };

  const submit = async () => {
    const v = validate();
    if (v.error) return setErr(v.error);
    const extraDetails = v.extraDetails;
    if (!file) return setErr('Please generate or attach the offer letter (PDF).');
    if (isStale) return setErr('Details changed after the offer letter was generated. Click "Regenerate" to update it.');

    const payload: ReleaseOfferForm = {
      ...f,
      currentCtc: withLpa(f.currentCtc),
      expectedCtc: withLpa(f.expectedCtc),
      proposedCtc: withLpa(f.proposedCtc),
      fixed: withLpa(f.fixed),
      variable: withLpa(f.variable),
      extraDetails,
      ...(isIntern ? {
        offerType: 'Intern' as OfferType,
        employmentType: 'Intern',
        intern: {
          ...intern,
          addressLine: intern.addressLine.trim(), city: intern.city.trim(), state: intern.state.trim(), pincode: intern.pincode.trim(),
          workingHours: intern.workingHours.trim(),
          duration: internDuration,
          fullAddress: [intern.addressLine.trim(), intern.city.trim(), `${intern.state.trim()} - ${intern.pincode.trim()}`].join(', '),
        },
      } : {
        appointment: {
          addressLine: intern.addressLine.trim(), city: intern.city.trim(), state: intern.state.trim(), pincode: intern.pincode.trim(),
          fullAddress: [intern.addressLine.trim(), intern.city.trim(), `${intern.state.trim()} - ${intern.pincode.trim()}`].join(', '),
          reportingManagerDesignation: appt.reportingManagerDesignation.trim(),
          reportingManagerOrg: appt.reportingManagerOrg.trim(),
        },
      }),
    };

    setBusy(true); setErr('');
    try { await onSubmit(payload, file); onClose(); }
    catch (e: any) { setErr(e?.message || 'Could not send the offer.'); }
    finally { setBusy(false); }
  };

  const minToday = todayISO();

  // "+ Add Field" footer used inside each card
  const AddFieldRow = ({ section }: { section: SectionKey }) => (
    <button type="button" onClick={() => addExtra(section)} style={addFieldBtn}>
      <Plus className="h-4 w-4" /> Add Field
    </button>
  );

  // Block of custom rows + button placed at the bottom of a card
  const cardExtras = (section: Exclude<SectionKey, 'custom'>, pad = 14) => (
    <div style={{ padding: `0 ${pad}px ${pad}px`, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <ExtraRows items={rowsOf(section)} minDate={minToday} onPatch={patchExtra} onRemove={removeExtra} />
      <div><AddFieldRow section={section} /></div>
    </div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: 'white', borderRadius: 16, width: '100%', maxWidth: 980, maxHeight: '94vh', overflowY: 'auto', padding: 22, boxShadow: '0 20px 60px rgba(0,0,0,.3)' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
          <div style={{ width: 48, height: 48, borderRadius: '50%', background: '#6366F1', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Send className="h-5 w-5" style={{ color: 'white' }} />
          </div>
          <div style={{ flex: 1 }}>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700, color: '#1E1B4B' }}>Send Offer to Candidate</h2>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: '#4B5563' }}>Review details, attach the offer letter and send the offer to the candidate.</p>
          </div>
          <button onClick={onClose} disabled={busy} aria-label="Close" style={iconBtn}><X className="h-5 w-5" /></button>
        </div>

        {/* Employment type: decides which fields and which letter template are used */}
        <div style={{ ...card, marginBottom: 14, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <p style={{ ...lab, margin: 0 }}>Employment Type <span style={{ color: '#DC2626' }}>*</span></p>
          <div role="radiogroup" aria-label="Employment type" style={{ display: 'inline-flex', border: `1px solid ${BORDER}`, borderRadius: 8, overflow: 'hidden' }}>
            {(['Experienced Employee', 'Intern'] as OfferType[]).map(t => {
              const sel = offerType === t;
              return (
                <button
                  key={t} type="button" role="radio" aria-checked={sel}
                  disabled={busy || generating}
                  onClick={() => switchType(t)}
                  style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer', background: sel ? BRAND : 'white', color: sel ? 'white' : '#374151' }}
                >{t}</button>
              );
            })}
          </div>
        </div>

        {/* Two columns */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14, alignItems: 'start' }}>

          {/* LEFT */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={card}>
              <div style={cardHead}><User className="h-4 w-4" style={{ color: '#6D28D9' }} /> Candidate Details</div>
              <div style={grid2}>
                <Field label="Candidate Name" req><ReadOnlyIcon value={f.candidateName} icon={<User className="h-4 w-4" />} /></Field>
                <Field label="Total Experience" req><SelectBox value={f.totalExperience} options={EXPERIENCE_OPTIONS} onChange={up('totalExperience')} /></Field>
                <Field label="Notice Period" req><input style={inp} value={f.noticePeriod} onChange={upInput('noticePeriod')} placeholder="e.g. Immediate" /></Field>
                <Field label="Recruiter"><ReadOnlyIcon value={f.recruiter} icon={<Mail className="h-4 w-4" />} /></Field>
              </div>
              {cardExtras('candidate')}
            </div>

            <div style={card}>
              <div style={cardHead}><IndianRupee className="h-4 w-4" style={{ color: '#4338CA' }} /> Salary Details</div>
              <div style={grid2}>
                <Field label="Current CTC"><SuffixInput suffix="LPA" value={f.currentCtc} onChange={up('currentCtc')} /></Field>
                <Field label="Expected CTC"><SuffixInput suffix="LPA" value={f.expectedCtc} onChange={up('expectedCtc')} /></Field>
                <Field label="Proposed Offer CTC"><SuffixInput suffix="LPA" value={f.proposedCtc} onChange={up('proposedCtc')} placeholder="e.g. 12" /></Field>
                <Field label="Fixed Component"><SuffixInput suffix="LPA" value={f.fixed} onChange={up('fixed')} /></Field>
                <Field label="Variable Component"><SuffixInput suffix="LPA" value={f.variable} onChange={up('variable')} /></Field>
                <Field label="Other Benefits"><input style={inp} value={f.otherBenefits} onChange={upInput('otherBenefits')} placeholder="e.g. Health Insurance" /></Field>
              </div>
              {cardExtras('salary')}
            </div>
          </div>

          {/* RIGHT */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={card}>
              <div style={cardHead}><Briefcase className="h-4 w-4" style={{ color: '#9F1239' }} /> Role &amp; Project Details</div>
              <div style={grid2}>
                <Field label="Designation" req><SelectBox value={f.designation} options={DESIGNATION_OPTIONS} onChange={up('designation')} /></Field>
                <Field label="Project / Client"><input style={inp} value={f.projectClient} onChange={upInput('projectClient')} placeholder="—" /></Field>
                <Field label="Work Location" req><input style={inp} value={f.workLocation} onChange={upInput('workLocation')} /></Field>
                <Field label="Work Mode" req><SelectBox value={f.workMode} options={WORK_MODES} onChange={up('workMode')} /></Field>
                <Field label="Employment Type">
                  {isIntern
                    ? <ReadOnlyIcon value="Intern" icon={<Briefcase className="h-4 w-4" />} />
                    : <SelectBox value={f.employmentType} options={EMPLOYMENT_TYPES.filter(t => t !== 'Intern')} onChange={up('employmentType')} />}
                </Field>
                {!isIntern && <Field label="Proposed Joining Date"><DateField value={f.joiningDate} min={minToday} onChange={up('joiningDate')} /></Field>}
                <Field label="Reporting Manager" req={!isIntern} error={fe.reportingManager}>
                  <input style={inp} value={f.reportingManager} onChange={e => { upInput('reportingManager')(e); clearFe('reportingManager'); }} placeholder="e.g. Ms. Priya Sharma" autoComplete="off" />
                </Field>
                <Field label="Offer Response Deadline" req><DateField value={f.offerExpiryDate} min={minToday} onChange={up('offerExpiryDate')} /></Field>
              </div>
              {cardExtras('role')}
            </div>

            <div style={{ ...card, background: '#ECFDF5', borderColor: '#BBF7D0' }}>
              <div style={{ ...cardHead, background: '#DCFCE7', borderBottomColor: '#BBF7D0' }}>
                <ShieldCheck className="h-4 w-4" style={{ color: '#059669' }} /> Verification Status
              </div>
              <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13 }}>
                {[['Identity Verification', 'Verified'], ['Education Verification', 'Verified'], ['Employment History', 'Verified'], ['Background Check', f.backgroundCheck || 'Verified']].map(([k, val]) => (
                  <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckSquare className="h-4 w-4" style={{ color: '#059669', flexShrink: 0 }} />
                    <span style={{ width: 160 }}>{k}</span><span>:</span>
                    <span style={{ color: '#059669', fontWeight: 600 }}>{val}</span>
                  </div>
                ))}
              </div>
              {cardExtras('verification', 14)}
            </div>
          </div>
        </div>

        {/* Appointment letter details (Experienced Employee only) */}
        {!isIntern && (
          <div style={{ ...card, marginTop: 14 }}>
            <div style={cardHead}><FileText className="h-4 w-4" style={{ color: '#0F766E' }} /> Appointment Letter Details</div>
            <div style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Address" req error={fe.addressLine}>
                  <input style={inp} value={intern.addressLine} onChange={e => upI('addressLine')(e.target.value)} placeholder="House / street / area" />
                </Field>
                {addressPrefilled && <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6B7280' }}>Auto-filled from the candidate record. You can edit it.</p>}
              </div>
              <Field label="City" req error={fe.city}><input style={inp} value={intern.city} onChange={e => upI('city')(e.target.value)} /></Field>
              <Field label="State" req error={fe.state}><input style={inp} value={intern.state} onChange={e => upI('state')(e.target.value)} /></Field>
              <Field label="Pincode" req error={fe.pincode}>
                <input style={inp} inputMode="numeric" maxLength={6} value={intern.pincode} onChange={e => upI('pincode')(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Field label="Reporting Manager Designation" req error={fe.reportingManagerDesignation}>
                <input style={inp} value={appt.reportingManagerDesignation} onChange={e => upA('reportingManagerDesignation')(e.target.value)} placeholder="e.g. ADM - Operations" />
              </Field>
              <Field label="Reporting Manager Organisation">
                <input style={inp} value={appt.reportingManagerOrg} onChange={e => upA('reportingManagerOrg')(e.target.value)} placeholder="e.g. QAonCloud" />
              </Field>
            </div>
          </div>
        )}

        {/* Internship details (Intern only) */}
        {isIntern && (
          <div style={{ ...card, marginTop: 14 }}>
            <div style={cardHead}><GraduationCap className="h-4 w-4" style={{ color: '#0F766E' }} /> Internship Details</div>
            <div style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Address" req error={fe.addressLine}>
                  <input style={inp} value={intern.addressLine} onChange={e => upI('addressLine')(e.target.value)} placeholder="House / street / area" />
                </Field>
                {addressPrefilled && <p style={{ margin: '4px 0 0', fontSize: 11, color: '#6B7280' }}>Auto-filled from the candidate record. You can edit it.</p>}
              </div>
              <Field label="City" req error={fe.city}><input style={inp} value={intern.city} onChange={e => upI('city')(e.target.value)} /></Field>
              <Field label="State" req error={fe.state}><input style={inp} value={intern.state} onChange={e => upI('state')(e.target.value)} /></Field>
              <Field label="Pincode" req error={fe.pincode}>
                <input style={inp} inputMode="numeric" maxLength={6} value={intern.pincode} onChange={e => upI('pincode')(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Field label="Internship Start Date" req error={fe.startDate}><DateField value={intern.startDate} onChange={upI('startDate')} /></Field>
              <Field label="Internship End Date" req error={fe.endDate}><DateField value={intern.endDate} min={intern.startDate || undefined} onChange={upI('endDate')} /></Field>
              <Field label="Internship Duration" req error={fe.duration}>
                <ReadOnlyIcon value={internDuration || 'Auto-calculated from the dates'} icon={<Calendar className="h-4 w-4" />} />
              </Field>
              <Field label="Working Hours / Time Period" req error={fe.workingHours}>
                <input style={inp} value={intern.workingHours} onChange={e => upI('workingHours')(e.target.value)} placeholder="e.g. 9:30 AM to 6:30 PM, Mon-Fri" />
              </Field>
              <Field label="Monthly Stipend" req error={fe.monthlyStipend}>
                <SuffixInput suffix="Rs / month" value={intern.monthlyStipend} onChange={upI('monthlyStipend')} placeholder="e.g. 15000" />
              </Field>
              <Field label="Date of Joining" req error={fe.joiningDate}>
                <DateField value={f.joiningDate} min={minToday} onChange={v => { up('joiningDate')(v); clearFe('joiningDate'); }} />
              </Field>
            </div>
          </div>
        )}

        {/* Custom category: HR names the category and adds its fields */}
        <div style={{ ...card, marginTop: 14, border: '1.5px solid #6366F1' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: BRAND_SOFT }}>
            <span style={{ width: 26, height: 26, borderRadius: '50%', background: BRAND, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Plus className="h-4 w-4" style={{ color: 'white' }} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <input
                value={categoryName}
                onChange={e => { setCategoryName(e.target.value); setErr(''); }}
                placeholder="Category name (e.g. Additional Benefits)"
                aria-label="Category name"
                maxLength={60}
                style={{ ...inp, height: 34, fontWeight: 700, fontSize: 14, color: '#1E1B4B', maxWidth: 420 }}
              />
              <span style={{ display: 'block', fontSize: 12, color: '#4B5563', marginTop: 4 }}>
                Name a new category and add the details you want to share with the candidate (optional).
              </span>
            </div>
            <button type="button" onClick={() => setExtrasOpen(o => !o)} aria-label={extrasOpen ? 'Collapse' : 'Expand'} style={iconBtn}>
              {extrasOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>

          {extrasOpen && (
            <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <ExtraRows wide items={rowsOf('custom')} minDate={minToday} onPatch={patchExtra} onRemove={removeExtra} />
              <div><AddFieldRow section="custom" /></div>
            </div>
          )}
        </div>

        {/* Offer letter attachment (required by the API) */}
        <div style={{ ...card, marginTop: 14 }}>
          <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <FileText className="h-5 w-5" style={{ color: file ? '#DC2626' : '#6B7280', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 200 }}>
              <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#1E1B4B' }}>
                Offer Letter Attachment <span style={{ color: '#DC2626' }}>*</span>
              </p>
              <p style={{ margin: 0, fontSize: 12, color: '#6B7280', wordBreak: 'break-all' }}>
                {file
                  ? `${file.name} (${Math.ceil(file.size / 1024)} KB)${fileSource === 'generated' ? ' · generated from the form' : ''}`
                  : 'Generate from the form above, or upload a PDF (max 4 MB)'}
              </p>
              {isStale && (
                <p style={{ margin: '2px 0 0', fontSize: 12, color: '#B45309', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <AlertCircle className="h-3 w-3" /> Details changed since this letter was generated. Regenerate to update it.
                </p>
              )}
            </div>
            <input ref={fileRef} type="file" accept="application/pdf" onChange={pickFile} style={{ display: 'none' }} />
            <button
              type="button"
              onClick={generate}
              disabled={generating || busy}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: generating ? '#A5B4FC' : BRAND, color: 'white', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: generating ? 'not-allowed' : 'pointer' }}
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {generating ? 'Generating…' : file && fileSource === 'generated' ? 'Regenerate' : 'Generate Offer'}
            </button>
            {file ? (
              <>
                <button type="button" onClick={preview} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid #6366F1', color: BRAND, background: 'white', borderRadius: 8, padding: '7px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                  <Eye className="h-4 w-4" /> Preview
                </button>
                <button type="button" onClick={() => { setFile(null); setFileSource(null); setGenKey(''); if (fileRef.current) fileRef.current.value = ''; }} style={{ background: 'none', border: 'none', color: BRAND, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Remove</button>
              </>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px dashed #818CF8', color: BRAND, background: BRAND_SOFT, borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                <Upload className="h-4 w-4" /> Upload PDF
              </button>
            )}
          </div>
        </div>

        {/* Footer */}
        <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260, display: 'flex', alignItems: 'center', gap: 8, background: BRAND_SOFT, border: '1px solid #C7D2FE', borderRadius: 8, padding: '10px 14px', fontSize: 12, color: '#3730A3' }}>
            <Info className="h-4 w-4" style={{ flexShrink: 0 }} />
            An offer email with the attached offer letter will be sent to the candidate after you click Send Offer.
          </div>
          <button onClick={onClose} disabled={busy} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid #D1D5DB', background: 'white', borderRadius: 8, padding: '10px 22px', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
            <X className="h-4 w-4" /> Cancel
          </button>
          <button onClick={submit} disabled={busy} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: busy ? '#A5B4FC' : BRAND, color: 'white', border: 'none', borderRadius: 8, padding: '10px 24px', fontWeight: 700, fontSize: 13, cursor: busy ? 'not-allowed' : 'pointer' }}>
            <Send className="h-4 w-4" /> {busy ? 'Sending…' : 'Send Offer'}
          </button>
        </div>
        {err && <p style={{ color: '#DC2626', fontSize: 12, marginTop: 10, display: 'flex', alignItems: 'center', gap: 4 }}><AlertCircle className="h-3 w-3" />{err}</p>}
      </div>
    </div>
  );
};

export default ReleaseOfferModal;