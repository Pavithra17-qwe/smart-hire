'use server';

import { z } from 'genkit';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';

const CandidateResumeExtractionInputSchema = z.object({
  fileName: z.string(),
  fileType: z.string(),
  fileDataB64: z.string(),
});
export type CandidateResumeExtractionInput = z.infer<typeof CandidateResumeExtractionInputSchema>;

const CandidateResumeExtractionOutputSchema = z.object({
  candidateName: z.string().optional(),
  candidateEmail: z.string().optional(),
  phoneNumber: z.string().optional(),
  currentLocation: z.string().optional(),        // ← NEW
  permanentLocation: z.string().optional(),       // ← NEW
  candidateDesignation: z.string().optional(),
  experience: z.string().optional(),
  currentCtc: z.string().optional(),
  expectedCtc: z.string().optional(),
  noticePeriod: z.enum(["Immediate", "15 Days", "30 Days", "60 Days", "90 Days"]).optional(),
  isComfortableOnsite: z.enum(["Yes", "No"]).optional(),
  currentCompany: z.string().optional(),
  companies: z.array(z.string()).optional(),     // ← NEW: every employer found on the resume
  skills: z.array(z.string()).optional(),
});
export type CandidateResumeExtractionOutput = z.infer<typeof CandidateResumeExtractionOutputSchema>;

// ─── Employers on the resume ─────────────────────────────────────────────────
// Best-effort: looks inside the work-experience section for lines that name a company
// ("… Pvt Ltd", "… Technologies", "Company: …", "at …"). The candidate can still add
// companies that are missed on the document-upload form.
const COMPANY_SUFFIX = /\b(?:pvt\.?|private|ltd\.?|limited|llp|inc\.?|corp\.?|corporation|technologies|technology|tech|solutions|systems|services|software|softwares|consulting|consultancy|consultants|labs|infotech|infosystems|infoways|global|enterprises?|industries|networks|digital|analytics|it\s+services)\b/i;
const NOT_COMPANY = /@|https?:|www\.|\b(?:university|college|school|institute|academy|board|cbse|icse|b\.?\s?tech|m\.?\s?tech|bachelor|master|degree|certification|certified|course|project\s*(?:name|title)?|client\s*:|tools?\s*:|environment\s*:|skills?\s*:)\b/i;
const ROLE_OR_DATE = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:engineer|developer|analyst|tester|manager|lead|intern|trainee|executive|architect|designer|administrator|specialist|present|current)\b/i;
const EMPLOY_VERB = /\b(?:work(?:ed|ing)|employed|join(?:ed)?|associated|serv(?:ed|ing))\b/i;
// "… as a Test Engineer in HCL Technologies, Chennai, from …" → "HCL Technologies"
const IN_COMPANY = /\b(?:in|at|with|for)\s+([A-Z][A-Za-z0-9&.'\s]{1,60}?)(?=\s*(?:,|\(|\.\s|\.$|\bfrom\b|\bsince\b|\btill\b|\buntil\b|\bas\b|\s[-–—|]\s|$))/g;
const SECTION_START = /^(?:professional|work|employment|career)?\s*(?:experience|history|employment\s*history|work\s*history|career\s*history)(?:\s*details)?\s*[:\-–]*\s*$/i;
const SECTION_END = /^(?:education|academic|qualifications?|skills?|technical\s*skills|projects?|certifications?|achievements?|awards?|declaration|personal\s*(?:details|information)|hobbies|languages?|interests?|strengths?|summary|objective|profile)\b.{0,25}$/i;

function cleanCompany(raw: string): string {
  let c = raw
    .replace(/^(?:company|organi[sz]ation|employer|working\s+(?:at|with|in)|worked\s+(?:at|with|in)|currently\s+(?:working\s+)?(?:at|with|in))\s*[:\-–]?\s*/i, '')
    .replace(/^[•·*\-–\s]+/, '');
  // cut at separators / dates / designation
  c = c.split(/\s[|–—]\s|\s-\s|\s\(|,|\s(?:from|since|as)\s|\s(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{2,4}|\s\d{4}\b|\s\d{1,2}\/\d{2,4}/i)[0];
  return c.replace(/[\s.:;\-–]+$/, '').trim();
}

function extractCompaniesFromText(text: string, currentCompany?: string): string[] {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  // Narrow to the experience section(s) when the resume has one
  let section: string[] = [];
  let inside = false;
  for (const l of lines) {
    if (SECTION_START.test(l)) { inside = true; continue; }
    if (inside && SECTION_END.test(l)) { inside = false; continue; }
    if (inside) section.push(l);
  }
  if (!section.length) section = lines;

  const found: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const c = cleanCompany(name);
    if (c.length < 3 || c.length > 60 || /\d{3,}/.test(c) || NOT_COMPANY.test(c) || ROLE_OR_DATE.test(c)) return;
    const key = c.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(pvt|private|ltd|limited|llp|inc|corp|corporation|co|company|the)\b/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) return;
    // a bare suffix word ("Software", "Technologies Pvt Ltd") is not a company name
    if (!key.replace(new RegExp(COMPANY_SUFFIX.source, 'gi'), ' ').replace(/[^a-z0-9]/gi, '').trim()) return;
    seen.add(key);
    found.push(c);
  };

  if (currentCompany) add(currentCompany);
  for (const l of section) {
    const labelled = l.match(/(?:company|organi[sz]ation|employer)\s*[:\-–]\s*(.+)/i);
    if (labelled) { add(labelled[1]); continue; }
    // "Worked as a Senior Engineer in CSS Corp pvt, Chennai, from …" — take the last "in/at/with/for <Name>"
    const inMatches = Array.from(l.matchAll(IN_COMPANY));
    const last = inMatches[inMatches.length - 1]?.[1]?.split(/\s(?:in|at|with|for)\s/).pop();
    if (last && (EMPLOY_VERB.test(l) || COMPANY_SUFFIX.test(last))) { add(last); continue; }
    if (COMPANY_SUFFIX.test(l) && !NOT_COMPANY.test(l) && l.length <= 120) {
      // "Senior QA | Acme Technologies Pvt Ltd | 2021 - Present" → pick the part that names the company
      const parts = l.split(/\s[|–—]\s|\s-\s|,/);
      add(parts.find(p => COMPANY_SUFFIX.test(p)) ?? l);
    }
  }
  // "Organization: …" / "Company: …" lines anywhere (e.g. under Projects) also name employers
  for (const l of lines) {
    const labelled = l.match(/^(?:[•·*\-–\s]*)(?:company|organi[sz]ation|employer)\s*[:\-–]\s*(.+)/i);
    if (labelled) add(labelled[1]);
  }
  return found.slice(0, 10);
}

function parseResumeText(text: string): CandidateResumeExtractionOutput {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  const JOB_TITLE_WORDS = /(?:management|engineer|developer|analyst|manager|consultant|officer|executive|associate|specialist|coordinator|director|lead|architect|designer|summary|objective|profile|experience|education|skills|contact|address|mobile|phone|email|linkedin|github|competencies|testing|agile|result|targeting|professional|dedicated|software|tester|responsibilities|description|title|client|period|tools|areas|key)/i;

  const isNameLike = (l: string) => {
    const words = l.trim().split(/\s+/);
    return (
      words.length >= 2 && words.length <= 4 &&
      words.every(w => /^[A-Za-z]+$/.test(w)) &&
      !/\d/.test(l) &&
      !l.includes('@') && !l.includes('+') &&
      !JOB_TITLE_WORDS.test(l)
    );
  };

  const toTitleCase = (s: string) =>
    s.replace(/\w+/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

  const emailMatch = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch?.[0] || '';

  const phoneMatch = text.match(/(?:\+91[\s\-]?)?[6-9]\d{9}/);
  const phone = phoneMatch?.[0]?.replace(/\D/g, '').slice(-10) || '';

  const currentLocationMatch = text.match(/current\s*location\s*[:\-]\s*([^\n,]{2,40})/i);
  const currentLocation = currentLocationMatch?.[1]?.trim();

  const permanentLocationMatch = text.match(/permanent\s*location\s*[:\-]\s*([^\n,]{2,40})/i);
  const permanentLocation = permanentLocationMatch?.[1]?.trim();

  // ── moved up: companyMatch must exist before designationMatch references it ──
  const companyMatch =
    text.match(/(?:currently\s*(?:working\s*)?(?:at|with|in)|employer\s*[:\-])\s*([A-Za-z0-9\s&.,]+?)(?:\n|,|\.|\|)/i) ||
    text.match(/([A-Za-z0-9\s&.]+)\s*[\|–\-]\s*(?:present|current)/i);
  const currentCompany = companyMatch?.[1]?.trim() || '';

  // ── designation: try an explicit "Designation:" label first, then fall back
  // to the line immediately preceding a "Present/Current" marker (same pattern
  // companyMatch uses for the employer line) ──
  const directDesignationMatch = text.match(
    /(?:current\s*designation|designation|current\s*role|job\s*title)\s*[:\-]\s*([^\n,]{2,60})/i
  );
  const designationFallbackMatch = !directDesignationMatch && companyMatch
    ? text.match(/^(.*?)(?:\n).*?(?:present|current)/im)
    : null;
  const candidateDesignation =
    (directDesignationMatch?.[1] || designationFallbackMatch?.[1])?.trim();

  const onsiteMatch = text.match(/comfortable\s*(?:working\s*)?onsite\s*[:\-]?\s*(yes|no)/i);
  const isComfortableOnsite: "Yes" | "No" | undefined =
    onsiteMatch ? (onsiteMatch[1].toLowerCase() === 'yes' ? 'Yes' : 'No') : undefined;

  let nameLine = '';
  const nameLabelMatch = text.match(/(?:^|\n)\s*name\s*[:\-]\s*([A-Za-z\s]{3,40}?)(?:\n|$)/im);
  if (nameLabelMatch) nameLine = nameLabelMatch[1].trim();

  if (!nameLine && phone) {
    const rawPhone = phoneMatch?.[0] || '';
    const phoneIndex = text.indexOf(rawPhone);
    if (phoneIndex !== -1) {
      const afterLines = text.substring(phoneIndex, phoneIndex + 200).split('\n').map(l => l.trim()).filter(Boolean);
      nameLine = afterLines.slice(1).find(isNameLike) || '';
    }
  }
  if (!nameLine && email) {
    const emailIndex = text.indexOf(email);
    if (emailIndex !== -1) {
      const nearLines = text.substring(Math.max(0, emailIndex - 50), emailIndex + 300).split('\n').map(l => l.trim()).filter(Boolean);
      nameLine = nearLines.find(isNameLike) || '';
    }
  }
  if (!nameLine) nameLine = lines.find(isNameLike) || '';
  if (!nameLine) nameLine = lines[0] || '';

  const expMatch = text.match(/(\d+\.?\d*)\s*(?:\+\s*)?(?:years?|yrs?)\s*(?:of\s*)?(?:experience|exp)?/i);
  const experience = expMatch?.[1] || '';

  const ctcMatch = text.match(/current\s*ctc\s*[:\-]?\s*([0-9,.]+\s*(?:lpa|lakhs?|lacs?|k)?)/i);
  const currentCtc = ctcMatch?.[1]?.replace(/[^0-9.]/g, '') || '';

  const ectcMatch = text.match(/expected\s*ctc\s*[:\-]?\s*([0-9,.]+\s*(?:lpa|lakhs?|lacs?|k)?)/i);
  const expectedCtc = ectcMatch?.[1]?.replace(/[^0-9.]/g, '') || '';

  let noticePeriod: "Immediate" | "15 Days" | "30 Days" | "60 Days" | "90 Days" | undefined;
  const noticeMatch = text.match(/notice\s*period\s*[:\-]?\s*([^\n,]+)/i);
  if (noticeMatch) {
    const n = noticeMatch[1].toLowerCase();
    if (n.includes('immediate') || n.includes('0')) noticePeriod = 'Immediate';
    else if (n.includes('15')) noticePeriod = '15 Days';
    else if (n.includes('30') || n.includes('one month') || n.includes('1 month')) noticePeriod = '30 Days';
    else if (n.includes('60') || n.includes('two month') || n.includes('2 month')) noticePeriod = '60 Days';
    else if (n.includes('90') || n.includes('three month') || n.includes('3 month')) noticePeriod = '90 Days';
  }

  const skillsMatch = text.match(/skills?\s*[:\-]?\s*([\s\S]{0,500}?)(?:\n\n|\n[A-Z]|experience|education|$)/i);
  let skills: string[] = [];
  if (skillsMatch) {
    skills = skillsMatch[1]
      .split(/[,\n•·\|\/]/)
      .map(s => s.trim())
      .filter(s => s.length > 1 && s.length < 40 && !/^\d+$/.test(s))
      .slice(0, 20);
  }

  return {
    candidateName: nameLine ? toTitleCase(nameLine) : undefined,
    candidateEmail: email || undefined,
    phoneNumber: phone || undefined,
    experience: experience || undefined,
    currentLocation: currentLocation || undefined,
    permanentLocation: permanentLocation || undefined,
    candidateDesignation: candidateDesignation || undefined,
    currentCtc: currentCtc || undefined,
    expectedCtc: expectedCtc || undefined,
    noticePeriod,
    isComfortableOnsite,
    currentCompany: currentCompany || undefined,
    companies: (() => { const c = extractCompaniesFromText(text, currentCompany); return c.length ? c : undefined; })(),
    skills: skills.length > 0 ? skills : undefined,
  };
}

export async function candidateResumeExtraction(
  input: CandidateResumeExtractionInput
): Promise<CandidateResumeExtractionOutput> {
  const buffer = Buffer.from(input.fileDataB64, 'base64');

  const empty: CandidateResumeExtractionOutput = {
    candidateName: undefined, candidateEmail: undefined,
    phoneNumber: undefined, experience: undefined,
    currentLocation: undefined, permanentLocation: undefined,
    candidateDesignation: undefined, isComfortableOnsite: undefined,
    currentCtc: undefined, expectedCtc: undefined,
    noticePeriod: undefined, currentCompany: undefined, companies: undefined, skills: undefined,
  };

  let text = '';

  try {
    if (input.fileType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value;
      console.log('DOCX text (first 300):', text.substring(0, 300));

    } else if (input.fileType === 'application/pdf') {
      try {
        const data = await pdfParse(buffer);
        text = data.text;
        console.log('PDF text (first 300):', text.substring(0, 300));

        if (!text || text.trim().length < 50) {
          console.warn('Weak PDF extraction - scanned/image PDF');
          return empty;
        }
      } catch (e) {
        console.error('PDF parse failed:', e);
        text = '';
      }

    } else {
      text = buffer.toString('utf-8');
    }

  } catch (err) {
    console.error('Extraction error:', err);
    return empty;
  }

  if (!text.trim()) {
    console.warn('No text extracted!');
    return empty;
  }

  const result = parseResumeText(text);
  console.log('Parsed result:', JSON.stringify(result));
  return result;
}
// Used by the candidate document-upload form: companies listed on an already-saved resume
export async function extractResumeCompanies(input: { fileType: string; fileDataB64: string }): Promise<string[]> {
  const result = await candidateResumeExtraction({ fileName: 'resume', fileType: input.fileType, fileDataB64: input.fileDataB64 });
  return result.companies || [];
}