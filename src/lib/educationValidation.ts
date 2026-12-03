// Shared by the onboarding form (frontend) and /api/documents/submit (backend)

export const MAX_EDUCATION_GAP_YEARS = 2;

// Normal length of each course, in years. The "gap" is any time beyond this between two passing years.
// e.g. 12th 2020 -> B.Tech 2024 is a 4-year course with a 0-year gap; 12th 2020 -> B.Tech 2027 is a 3-year gap.
export const COURSE_YEARS = { twelfth: 2, grad: 4 };

export const EDUCATION_GAP_ERROR =
  'Education gap between qualifications must not exceed 2 years. Please verify your passing years.';
export const EDUCATION_ORDER_ERROR =
  'Passing years must be in chronological order (10th → 12th → Graduation). Please verify your passing years.';

type EduYears = { tenthYear?: unknown; twelfthYear?: unknown; gradYear?: unknown };

// Returns errors keyed by the field that should show them ({} when valid). Missing years are skipped.
export function validateEducationYears(edu: EduYears = {}): { twelfthYear?: string; gradYear?: string } {
  const out: { twelfthYear?: string; gradYear?: string } = {};
  const yr = (v: unknown) => (/^\d{4}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : 0);
  const tenth = yr(edu.tenthYear), twelfth = yr(edu.twelfthYear), grad = yr(edu.gradYear);

  const check = (prev: number, cur: number, course: number, key: 'twelfthYear' | 'gradYear') => {
    if (!prev || !cur) return;
    if (cur < prev) out[key] = EDUCATION_ORDER_ERROR;
    else if (cur - prev - course > MAX_EDUCATION_GAP_YEARS) out[key] = EDUCATION_GAP_ERROR;
  };
  check(tenth, twelfth, COURSE_YEARS.twelfth, 'twelfthYear');
  check(twelfth, grad, COURSE_YEARS.grad, 'gradYear');
  return out;
}