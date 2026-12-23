export type DocRequirement = {
  key: string;
  label: string;
  required: boolean;                // required for everyone
  requiredForExperienced?: boolean; // required only when the candidate picks "Experienced"
  experiencedOnly?: boolean;        // hidden for freshers
  multiple?: boolean;               // candidate can add more files with "+" (keys: `${key}__${id}`)
};

export const DOCUMENT_REQUIREMENTS: DocRequirement[] = [
  { key: 'tenth', label: '10th Marksheet', required: true },
  { key: 'twelfth', label: 'Intermediate Marksheet', required: true },
  { key: 'btech', label: 'Graduation Marksheet', required: true },
  { key: 'provisional', label: 'Provisional Certificate', required: true },
  { key: 'aadhaar', label: 'Aadhaar Card', required: true },
  { key: 'pan', label: 'PAN Card', required: true },
  { key: 'payslips', label: 'Latest 3 Months Payslips', required: false, requiredForExperienced: true, experiencedOnly: true },
  { key: 'experience', label: 'Experience Certificate', required: false, requiredForExperienced: true, experiencedOnly: true, multiple: true },
  { key: 'offerLetter', label: 'Offer Letter (Latest)', required: false },
];

export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const ALLOWED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

export type EmploymentType = 'Fresher' | 'Experienced';

// "docKey" or "docKey__abc123" → the requirement it belongs to (null if unknown/invalid)
export function requirementForKey(docKey: string): DocRequirement | null {
  const [base, suffix, extra] = String(docKey || '').split('__');
  if (extra !== undefined) return null;
  const req = DOCUMENT_REQUIREMENTS.find(d => d.key === base);
  if (!req) return null;
  if (suffix === undefined) return req;
  return req.multiple && /^[a-z0-9]{1,16}$/i.test(suffix) ? req : null;
}

// Company names compared loosely: "Infosys Ltd." == "INFOSYS LIMITED" == "infosys"
export function normalizeCompany(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(pvt|private|ltd|limited|llp|inc|incorporated|corp|corporation|co|company|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}