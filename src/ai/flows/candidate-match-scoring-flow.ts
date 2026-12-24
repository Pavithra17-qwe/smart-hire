'use server';

import { ai } from '@/ai/genkit';
import { z } from 'genkit';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse'; // ← NEW IMPORT

async function withRetry<T>(fn: () => Promise<T>, retries = 3, delayMs = 5000): Promise<T> {
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err: any) {
      const isQuotaError =
        err?.message?.includes('RESOURCE_EXHAUSTED') ||
        err?.message?.includes('Too Many Requests');
      if (isQuotaError && i < retries - 1) {
        console.warn(`Quota hit, retrying in ${delayMs * (i + 1)}ms...`);
        await new Promise(res => setTimeout(res, delayMs * (i + 1)));
      } else {
        throw err;
      }
    }
  }
  throw new Error('Max retries exceeded');
}

const CandidateMatchScoringInputSchema = z.object({
  jdFileDataB64: z.string().optional(),
  jdFileType: z.string().optional(),
  jdText: z.string().optional(),
  resumeFileDataB64: z.string(),
  resumeFileType: z.string(),
  candidateProfile: z.object({
    experience: z.string().optional(),
    currentCtc: z.string().optional(),
    expectedCtc: z.string().optional(),
    noticePeriod: z.string().optional(),
    currentLocation: z.string().optional(),
    isComfortableOnsite: z.string().optional(),
    designation: z.string().optional(),
  }).optional(),
});
export type CandidateMatchScoringInput = z.infer<typeof CandidateMatchScoringInputSchema>;

const CandidateMatchScoringOutputSchema = z.object({
  matchScore: z.number().min(0).max(100).describe('Match score between 0 and 100'),
  summary: z.string().describe('Detailed explanation of the score'),
  // true = no score could be calculated (technical problem). matchScore is then 0 but is NOT a result for the candidate.
  failed: z.boolean().optional(),
});
export type CandidateMatchScoringOutput = z.infer<typeof CandidateMatchScoringOutputSchema>;

// ── Reading the AI reply ─────────────────────────────────────────────────────
// Models sometimes put real line breaks inside a JSON text value, or add text / code fences around the JSON.
// Both make a normal JSON parser fail, so the reply is cleaned up first. Returns null when it cannot be read.
function parseScoreReply(reply: string): { matchScore: number; summary: string } | null {
  const start = reply.indexOf('{');
  if (start < 0) return null;
  let json = '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const ch of reply.slice(start)) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      // Raw control characters are not allowed inside JSON text
      json += ch === '\n' ? '\\n' : ch === '\t' ? '\\t' : ch < ' ' ? '' : ch;
      continue;
    }
    json += ch;
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) break; // ignore anything after the object
  }
  try {
    const data = JSON.parse(json);
    const raw = data?.matchScore;
    const score = typeof raw === 'string' && raw.trim() ? Number(raw.replace('%', '')) : raw;
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) return null;
    return { matchScore: score, summary: String(data.summary ?? '').trim() };
  } catch {
    return null;
  }
}

const MAX_READ_ATTEMPTS = 3;
const FAILED_SUMMARY = 'The AI score could not be calculated because of a technical problem. This is not a result for the candidate. Please submit the evaluation again, or review the resume manually.';

// ── UPDATED: now handles both DOCX and PDF ──────────────────────────────────
async function extractText(b64: string, mime: string): Promise<string> {
  try {
    const buffer = Buffer.from(b64, 'base64');

    if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      const result = await mammoth.extractRawText({ buffer });
      return result.value || '';
    }

    if (mime === 'application/pdf') {
      const data = await pdfParse(buffer);
      return data.text || '';
    }

  } catch (err) {
    console.error('[extractText] Failed:', err);
  }
  return '';
}

export async function candidateMatchScoring(
  input: CandidateMatchScoringInput
): Promise<CandidateMatchScoringOutput> {
  return candidateMatchScoringFlow(input);
}

const candidateMatchScoringFlow = ai.defineFlow(
  {
    name: 'candidateMatchScoringFlow',
    inputSchema: CandidateMatchScoringInputSchema,
    outputSchema: CandidateMatchScoringOutputSchema,
  },
  async (input) => {

    let jdText: string | undefined;
    let jdDataUri: string | undefined;
    let resumeText: string | undefined;
    let resumeDataUri: string | undefined;
    const MAX_TEXT_LENGTH = 12000; // ← keeps token count safe

    // ── JD: plain text path ───────────────────────────────────────────────────
    if (input.jdText && input.jdText.trim().length > 10) {
      jdText = input.jdText.trim().slice(0, MAX_TEXT_LENGTH);
      console.log('[Scoring] JD is plain text, length:', jdText.length);
    }

    // ── JD: uploaded file path (PDF or DOCX) ─────────────────────────────────
    if (!jdText && !jdDataUri && input.jdFileDataB64 && input.jdFileType) {
      // ← UPDATED: extract text from PDF too, don't send raw base64
      const extracted = await extractText(input.jdFileDataB64, input.jdFileType);
      if (extracted.trim().length > 10) {
        jdText = extracted.trim().slice(0, MAX_TEXT_LENGTH);
        console.log('[Scoring] JD extracted from file, length:', jdText.length);
      } else {
        // Only fall back to dataUri if text extraction completely failed (e.g. scanned PDF)
        jdDataUri = `data:${input.jdFileType};base64,${input.jdFileDataB64}`;
        console.log('[Scoring] JD fallback to dataUri');
      }
    }

    // ── Resume: extract text first, never send raw PDF base64 ────────────────
    // ← THIS IS THE KEY FIX — old code was sending full PDF as base64 = 35k tokens
    console.log('[Scoring] resumeFileType:', input.resumeFileType);

    const extractedResume = await extractText(input.resumeFileDataB64, input.resumeFileType);

    if (extractedResume.trim().length > 10) {
      resumeText = extractedResume.trim().slice(0, MAX_TEXT_LENGTH);
      console.log('[Scoring] Resume extracted as text, length:', resumeText.length);
    } else {
      // Only fall back to dataUri if text extraction completely failed (scanned PDF)
      resumeDataUri = `data:${input.resumeFileType};base64,${input.resumeFileDataB64}`;
      console.log('[Scoring] Resume fallback to dataUri (scanned PDF?)');
    }

    // ── Guard ─────────────────────────────────────────────────────────────────
    const hasJD = (jdText !== undefined && jdText.length > 10) || !!jdDataUri;
    const hasResume = (resumeText !== undefined && resumeText.length > 10) || !!resumeDataUri;

    console.log('[Scoring] hasJD:', hasJD, '| hasResume:', hasResume);

    if (!hasJD) {
      console.error('[Scoring] No JD found - returning 0');
      return {
        matchScore: 0,
        summary: 'No Job Description was found. Please ensure the project has a JD entered as text or uploaded as a file.',
        failed: true,
      };
    }

    if (!hasResume) {
      console.error('[Scoring] No resume found - returning 0');
      return {
        matchScore: 0,
        summary: 'The resume could not be read. Please re-upload the resume and try again.',
        failed: true,
      };
    }

    // ── Candidate profile summary ─────────────────────────────────────────────
    const profile = input.candidateProfile;
    const profileText = profile ? `
--- CANDIDATE PROFILE (manually entered) ---
Experience:           ${profile.experience || 'Not specified'} years
Current CTC:          ${profile.currentCtc || 'Not specified'} LPA
Expected CTC:         ${profile.expectedCtc || 'Not specified'} LPA
Notice Period:        ${profile.noticePeriod || 'Not specified'}
Current Location:     ${profile.currentLocation || 'Not specified'}
Comfortable Onsite:   ${profile.isComfortableOnsite || 'Not specified'}
Applied Designation:  ${profile.designation || 'Not specified'}
` : '';

    // ── Build prompt ──────────────────────────────────────────────────────────
    const promptParts: any[] = [];

    // ↓↓↓ REPLACES the old promptParts.push({...}) block that started with
    // "You are an expert recruiter..." and had the old 5-part scoring
    // breakdown (Skill Match 35%, Experience Match 20%, etc.)
    promptParts.push({
      text: `You are an expert recruiter and talent evaluator. Evaluate the candidate holistically using three sources: the Job Description, the candidate's resume, and the manually entered profile data.
    
    Scoring breakdown:
    1. Skill Match (30%)        — technical and soft skills from the resume vs JD requirements (use semantic/conceptual matching, not exact keyword matching — e.g. "React.js" should match "React")
    2. Experience Match (20%)   — years and quality of experience vs JD requirements
    3. Role Relevance (15%)     — past roles, projects, and domain experience vs the target position
    4. Certifications & Keywords (10%) — relevant certifications, tools, domain terms, required technologies
    5. Responsibilities Alignment (5%) — how well past responsibilities map to the JD's stated responsibilities
    6. Profile Fit (20%)        — evaluate from the candidate profile data:
       • Does their Expected CTC seem reasonable for this role?
       • Is their notice period acceptable (Immediate/15 days = positive, 60-90 days = slight penalty)?
       • Does their current location match the job location or are they open to relocation?
       • Are they comfortable working onsite if the role requires it?
       • Does their designation/title match the applied role level?
    
    IMPORTANT SCORING RULES:
    - Do NOT penalize a candidate for missing optional/formatting details such as a missing phone number, missing LinkedIn URL, or resume formatting style. Score only on substantive skill/experience/role content.
    - Use semantic matching for skills and technologies — a candidate does not need the exact same wording as the JD to get credit for a matching skill.
    - Normalize the final matchScore using these bands so scores are meaningful and not compressed toward the low end:
      • 95–100 = Excellent match (nearly all requirements met with strong depth)
      • 85–94  = Very good match (most requirements met, minor gaps)
      • 75–84  = Good match (solid overlap, some gaps in secondary requirements)
      • 60–74  = Average match (partial overlap, several gaps)
      • 0–59   = Poor match (little relevant overlap)
    A genuinely strong, relevant resume should land in the 75+ range — do not default to conservative low scores out of caution.
    
    Return ONLY a valid JSON object with exactly these two keys:
    {
      "matchScore": <number from 0 to 100>,
      "summary": "<detailed explanation covering: skill strengths, experience fit, profile data assessment (CTC, notice period, location, onsite comfort), gaps, and final recommendation>"
    }
    
    No text before or after the JSON. No markdown. No code fences.
    Write the summary as one line of text, without line breaks or double quotes inside it.
    
    --- JOB DESCRIPTION ---
    `,
    });
    // ↑↑↑ end of replaced block ↑↑↑

    if (jdText) {
      promptParts.push({ text: jdText });
    } else if (jdDataUri) {
      promptParts.push({ media: { url: jdDataUri } });
    }

    promptParts.push({ text: '\n\n--- CANDIDATE RESUME ---\n' });

    if (resumeText) {
      promptParts.push({ text: resumeText });
    } else if (resumeDataUri) {
      promptParts.push({ media: { url: resumeDataUri } });
    }

    if (profileText) {
      promptParts.push({ text: profileText });
    }

    // ── Call Groq ─────────────────────────────────────────────────────────────
    // No output schema here: Genkit would parse the reply itself and throw on a stray line break.
    try {
      for (let attempt = 1; attempt <= MAX_READ_ATTEMPTS; attempt++) {
        console.log(`[Scoring] Calling Groq GPT-OSS 120B (attempt ${attempt})...`);

        const response = await withRetry(() =>
          ai.generate({
            model: 'groq/openai/gpt-oss-120b',
            prompt: promptParts,
          })
        );

        const result = parseScoreReply(response.text || '');
        if (result) {
          console.log('[Scoring] Score received:', result.matchScore);
          return result;
        }
        console.warn(`[Scoring] Attempt ${attempt}: the reply was not readable JSON (length ${(response.text || '').length})`);
      }
    } catch (err: any) {
      console.error('[Scoring] Groq call failed:', err?.message ?? err);
    }

    return { matchScore: 0, summary: FAILED_SUMMARY, failed: true };
  }
);