import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

const GROQ_WHISPER_LIMIT_BYTES = 24 * 1024 * 1024;

async function transcribeUrl(url: string, index: number): Promise<string> {
  try {
    let fetchUrl = url;
    if (url.includes('cloudinary.com')) {
      fetchUrl = url
        .replace('/upload/', '/upload/f_mp3,q_auto:eco/')
        .replace(/\.(webm|mp4|mov)$/i, '.mp3');
    }

    const c1 = new AbortController();
    const t1 = setTimeout(() => c1.abort(), 25000);
    let res = await fetch(fetchUrl, { signal: c1.signal });
    clearTimeout(t1);

    if (!res.ok && fetchUrl !== url) {
      const c2 = new AbortController();
      const t2 = setTimeout(() => c2.abort(), 25000);
      res = await fetch(url, { signal: c2.signal });
      clearTimeout(t2);
    }

    if (!res.ok) { console.warn(`Video ${index + 1} fetch failed: ${res.status}`); return ''; }

    const size = parseInt(res.headers.get('content-length') || '0');
    console.log(`Video ${index + 1} size: ${Math.round(size / 1024)}KB`);
    if (size > GROQ_WHISPER_LIMIT_BYTES) { console.warn(`Video ${index + 1} too large`); return ''; }

    const buffer = Buffer.from(await res.arrayBuffer());
    const isMP3  = fetchUrl.endsWith('.mp3');
    const form   = new FormData();
    form.append('file', new Blob([buffer], { type: isMP3 ? 'audio/mpeg' : 'audio/webm' }), `answer_${index + 1}.${isMP3 ? 'mp3' : 'webm'}`);
    form.append('model', 'whisper-large-v3');
    form.append('response_format', 'text');
    form.append('language', 'en');
    form.append('temperature', '0');

    const gc = new AbortController();
    const gt = setTimeout(() => gc.abort(), 40000);
    const groq = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: form,
      signal: gc.signal,
    });
    clearTimeout(gt);

    if (!groq.ok) { console.warn(`Whisper error Q${index + 1}: ${groq.status}`); return ''; }

    const text = (await groq.text()).trim();
    console.log(`✓ Q${index + 1} transcript (${text.split(/\s+/).length} words): ${text.substring(0, 80)}`);
    return text;
  } catch (e: any) {
    console.warn(`Transcribe error Q${index + 1}:`, e.message);
    return '';
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────
const urlsOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((t) => typeof t === 'string' && t.startsWith('http')) : [];

// transcripts may be an array OR an object keyed by question index
const textsOf = (v: unknown, n: number): string[] => {
  const out: string[] = Array.from({ length: n }, () => '');
  if (Array.isArray(v)) {
    v.forEach((t, i) => { if (i < n && typeof t === 'string' && !t.startsWith('http')) out[i] = t.trim(); });
  } else if (v && typeof v === 'object') {
    Object.entries(v as Record<string, unknown>).forEach(([k, t]) => {
      const i = Number(k);
      if (!isNaN(i) && i < n && typeof t === 'string') out[i] = t.trim();
    });
  }
  return out;
};

export async function POST(req: NextRequest) {
  try {
    const { token } = await req.json();

    const snap = await adminDb
      .collection('ai_interviews')
      .where('token', '==', token)
      .limit(1)
      .get();

    if (snap.empty) return NextResponse.json({ error: 'Token not found' }, { status: 404 });

    const interviewRef = snap.docs[0].ref;
    const doc          = snap.docs[0].data();
    const candidateId  = doc.candidateId   || '';
    const jobRole      = doc.jobRole        || '';
    const resumeText   = doc.resumeText     || '';
    const jd           = doc.jobDescription || '';

    // ── Candidate doc: this is where code answers, saved transcripts and
    //    measured camera scores actually live ─────────────────────────────────
    let cand: Record<string, any> = {};
    if (candidateId) {
      const cs = await adminDb.doc(`candidates/${candidateId}`).get();
      if (cs.exists) cand = cs.data() || {};
    }

    const questions: string[] =
      (Array.isArray(doc.questions) && doc.questions.length ? doc.questions : null) ??
      (Array.isArray(cand.l1AIQuestions) ? cand.l1AIQuestions : []);

    const totalQuestions = questions.length || Number(cand.l1AITotalQuestions) || 0;

    // ── Video URLs: prefer the dedicated field, fall back to the old place ────
    let videoUrls = urlsOf(doc.videoUrls);
    if (videoUrls.length === 0) videoUrls = urlsOf(doc.transcripts);

    console.log('[Rescore] Video URLs found:', videoUrls.length);

    if (videoUrls.length === 0 && !textsOf(cand.l1AITranscripts, totalQuestions).some(Boolean)) {
      return NextResponse.json({ error: 'No video URLs or saved transcripts found.' }, { status: 400 });
    }

    // ── Transcripts: start from what was already saved (live speech) ─────────
    const existing = textsOf(cand.l1AITranscripts ?? doc.transcripts, totalQuestions);

    // If every question points to the same merged file, Whisper can't split it
    // per question, so keep the saved live transcripts instead.
    const uniqueUrls = new Set(videoUrls);
    const isMergedVideo = uniqueUrls.size === 1 && totalQuestions > 1;

    let whisper: string[] = Array.from({ length: totalQuestions }, () => '');
    if (videoUrls.length > 0 && !isMergedVideo) {
      console.log('[Rescore] Transcribing', videoUrls.length, 'videos...');
      const results = await Promise.all(videoUrls.map((url, i) => transcribeUrl(url, i)));
      whisper = Array.from({ length: totalQuestions }, (_, i) => results[i] || '');
    } else if (isMergedVideo) {
      console.log('[Rescore] Merged single video detected - keeping saved live transcripts');
    }

    // Merge: use Whisper only when it produced something, never blank out saved text
    const transcripts: string[] = Array.from({ length: totalQuestions }, (_, i) =>
      (whisper[i] && whisper[i].trim()) ? whisper[i].trim() : existing[i]
    );

    console.log('[Rescore] Transcripts:', transcripts.map((t, i) =>
      `Q${i + 1}: ${t ? t.length + ' chars' : 'EMPTY'}`
    ));

    // ── Code answers: read from the candidate doc, per question ──────────────
    const savedTypes: any[]   = Array.isArray(cand.l1AIQuestionTypes)   ? cand.l1AIQuestionTypes   : [];
    const savedResults: any[] = Array.isArray(cand.l1AIQuestionResults) ? cand.l1AIQuestionResults : [];
    const codeArr: string[]   = Array.isArray(cand.l1AICodeAnswers)     ? cand.l1AICodeAnswers     : [];

    const isCodeText = (t: string) => /\bwrite\b|\bimplement\b|\bpseudocode\b/i.test(t);
    const typeOf = (i: number): 'coding' | 'theory' =>
      savedTypes[i] === 'coding' || savedTypes[i] === 'theory'
        ? savedTypes[i]
        : (isCodeText(questions[i] || '') ? 'coding' : 'theory');

    const codingIdx = questions.map((_, i) => (typeOf(i) === 'coding' ? i : -1)).filter((i) => i !== -1);

    const codeFor = (i: number): string => {
      const fromResults = savedResults[i]?.code;
      if (typeof fromResults === 'string' && fromResults.trim()) return fromResults.trim();

      if (codeArr.length === questions.length && codeArr[i]?.trim()) return codeArr[i].trim();

      const k = codingIdx.indexOf(i);
      if (k !== -1 && codeArr[k]?.trim()) return codeArr[k].trim();

      if (!codeArr.length && i === questions.length - 1 && typeOf(i) === 'coding') {
        const legacy = cand.l1AICodeAnswer ?? cand.codeAnswer ?? doc.l1AICodeAnswer ?? '';
        if (typeof legacy === 'string') return legacy.trim();
      }
      return '';
    };

    // ── Score with Groq ──────────────────────────────────────────────────────
    const isRealAnswer = (t: string, qi: number) =>
      !!t && t.trim().length >= 10 && t.trim().split(/\s+/).length >= (qi === 0 ? 5 : 8);

    const answerMap = questions.map((q, i) => {
      const code = codeFor(i);
      const spoken = isRealAnswer(transcripts[i] || '', i);
      return {
        question:   q,
        transcript: transcripts[i]?.trim() || '',
        code,
        answered:   spoken || code.length >= 10,
      };
    });

    const answeredCount = answerMap.filter((a) => a.answered).length;

    const answersText = answerMap.map((a, i) => {
      const parts = [`Q${i + 1} (${typeOf(i)}): ${a.question}`];
      parts.push(`Spoken answer: ${a.transcript || '[No speech detected]'}`);
      if (a.code) parts.push(`Code submitted:\n${a.code}`);
      parts.push(`Status: ${a.answered ? 'ANSWERED' : 'NOT_ANSWERED'}`);
      return parts.join('\n');
    }).join('\n\n');

    // Keep measured camera scores; only use defaults if none were measured
    const validScore = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 100;
    const keepBody = validScore(cand.l1AIBodyLanguageScore);
    const keepEye  = validScore(cand.l1AIEyeContactScore);

    const prompt = `You are a strict technical interviewer scoring a ${jobRole} candidate.

RESUME: ${resumeText}
JOB DESCRIPTION: ${jd}

INTERVIEW TRANSCRIPT (${answeredCount} of ${totalQuestions} answered):
${answersText}

SCORING RULES:
1. technicalScore (0-100): based on correctness of spoken answers AND submitted code. Code answers count as real answers. 0 if none answered.
2. communicationScore (0-100): based on clarity. 0 if none answered.
3. bodyLanguageScore and eyeContactScore: return 50 (they are measured separately).
4. recommendation: "Strong Yes" if overall >=80 AND answered>=4, "Yes" if >=65 AND >=3, "Maybe" if >=45 AND >=2, else "No"
5. summary: honest 2-3 sentences mentioning how many questions answered.

Respond ONLY with raw JSON:
{
  "technicalScore": 0,
  "communicationScore": 0,
  "bodyLanguageScore": 50,
  "eyeContactScore": 50,
  "summary": "",
  "technicalFeedback": "",
  "communicationFeedback": "",
  "bodyLanguageFeedback": "",
  "recommendation": "No",
  "strengths": [],
  "improvements": []
}`;

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [
          { role: 'system', content: 'You are a strict technical interviewer. Output ONLY raw JSON.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.1,
        max_tokens: 900,
      }),
    });

    const groqData  = await groqRes.json();
    const content   = groqData.choices?.[0]?.message?.content || '{}';
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    const ev        = JSON.parse(jsonMatch ? jsonMatch[0] : '{}');

    const clamp = (v: unknown) => Math.round(Math.max(0, Math.min(100, Number(v) || 0)));

    const tech = clamp(ev.technicalScore);
    const comm = clamp(ev.communicationScore);
    const body = keepBody ? cand.l1AIBodyLanguageScore : clamp(ev.bodyLanguageScore);
    const eye  = keepEye  ? cand.l1AIEyeContactScore   : clamp(ev.eyeContactScore);

    const overallCap =
      answeredCount === 0 ? 0 :
      answeredCount === 1 ? 40 :
      answeredCount === 2 ? 60 :
      answeredCount === 3 ? 75 : 100;

    const computed = Math.round(tech * 0.50 + comm * 0.35 + body * 0.075 + eye * 0.075);
    const final    = Math.min(computed, overallCap);

    let recommendation = String(ev.recommendation ?? 'No');
    if (answeredCount === 0) recommendation = 'No';
    else if (answeredCount <= 2 && final < 60) recommendation = 'Maybe';

    console.log('[Rescore] Final score:', final, '| Answered:', answeredCount, '/', totalQuestions);

    // ── Save: scores only. Code fields are never touched. ────────────────────
    await interviewRef.update({
      aiScore:                 final,
      aiTechnicalScore:        tech,
      aiCommunicationScore:    comm,
      aiBodyLanguageScore:     body,
      aiEyeContactScore:       eye,
      aiSummary:               String(ev.summary               || ''),
      aiTechnicalFeedback:     String(ev.technicalFeedback     || ''),
      aiCommunicationFeedback: String(ev.communicationFeedback || ''),
      aiBodyLanguageFeedback:  String(ev.bodyLanguageFeedback  || ''),
      aiRecommendation:        recommendation,
      aiStrengths:             Array.isArray(ev.strengths)    ? ev.strengths    : [],
      aiImprovements:          Array.isArray(ev.improvements) ? ev.improvements : [],
      transcripts,                                   // merged, never blanked
      ...(videoUrls.length ? { videoUrls } : {}),    // keep URLs recoverable
      answeredQuestions:       answeredCount,
      totalQuestions,
      scoredAt:                FieldValue.serverTimestamp(),
    });

    if (candidateId) {
      await adminDb.doc(`candidates/${candidateId}`).update({
        l1AIScore:               final,
        l1AITechnicalScore:      tech,
        l1AICommunicationScore:  comm,
        l1AIBodyLanguageScore:   body,
        l1AIEyeContactScore:     eye,
        l1AISummary:             String(ev.summary || ''),
        l1AIFeedback:            String(ev.technicalFeedback || ''),
        l1AIRecommendation:      recommendation,
        l1AIStrengths:           Array.isArray(ev.strengths)    ? ev.strengths    : [],
        l1AIImprovements:        Array.isArray(ev.improvements) ? ev.improvements : [],
        l1AIAnsweredCount:       answeredCount,
        l1AITotalQuestions:      totalQuestions,
        l1AITranscripts:         transcripts,          // merged, never blanked
        lastUpdated:             FieldValue.serverTimestamp(),
      });
    }

    return NextResponse.json({ success: true, score: final, answeredCount, transcripts });

  } catch (err: any) {
    console.error('[Rescore] Error:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}