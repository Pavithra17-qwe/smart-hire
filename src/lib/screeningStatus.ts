// Derives the Screening Round display status from existing candidate fields.
// Does NOT write to Firestore and does NOT touch l1Status.

const REPORT_GRACE_MS = 10 * 60 * 1000; // processing window before we call it failed

const toMs = (t: any): number =>
  t?.seconds ? t.seconds * 1000
  : t?.toMillis ? t.toMillis()
  : typeof t === 'number' ? t
  : t ? new Date(t).getTime() : 0;

// Same rule AIScoreReport already uses for `evaluationFailed`
export function isAIReportFailed(c: any): boolean {
  const score = c.l1AIScore ?? null;
  const summary = String(c.l1AISummary || '').toLowerCase();
  return (
    score === 0 &&
    (summary === '' ||
      summary.includes('failed') ||
      summary.includes('could not') ||
      summary.includes('manual review'))
  );
}

export function getScreeningDisplayStatus(c: any): string {
  const stored: string = c.l1Status || 'Locked';

  // Once HR/panel has decided (Selected/Rejected/On Hold/Expired/...), keep the stored status.
  if (!['Scheduled', 'Rescheduled'].includes(stored)) return stored;
  if (!['ai', 'manual'].includes(c.l1InterviewType)) return stored;

  const ai = c.l1AIStatus;

  if (ai === 'completed') {
    const score = c.l1AIScore;
    if (typeof score === 'number') {
      return isAIReportFailed(c) ? 'Needs Manual Review' : 'Interview Submitted';
    }
    // Submitted but no score yet → still processing, don't overwrite.
    // Only flag manual review once the processing window has clearly passed.
    const doneAt = toMs(c.l1AICompletedAt ?? c.l1AISubmittedAt);
    if (doneAt && Date.now() - doneAt > REPORT_GRACE_MS) return 'Needs Manual Review';
    return stored;
  }

  if (['in_progress', 'in-progress', 'started'].includes(ai)) return 'In Progress';

  return stored; // Scheduled / Rescheduled, not started
}