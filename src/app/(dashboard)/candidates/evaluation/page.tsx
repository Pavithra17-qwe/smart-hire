'use client';


import { useState, useEffect } from "react";
import { getBaseUrl } from '@/lib/getBaseUrl';
import {
  collection, addDoc, onSnapshot, serverTimestamp,
  query, where, getDocs, doc, getDoc, updateDoc,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import {
  Loader2, UserPlus, Upload, FileCheck, Sparkles, Info,
  Bot, ClipboardList, Code2, AlignLeft, RotateCcw, AlertCircle, Camera, Trash2,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { candidateResumeExtraction } from "@/ai/flows/candidate-resume-extraction-flow";
import { candidateMatchScoring } from "@/ai/flows/candidate-match-scoring-flow";
import { Textarea } from "@/components/ui/textarea";
import { logActivity } from "@/lib/activity-logger";


// ─── Types ─────────────────────────────────────────────────────────────────────
type InterviewMode = "ai" | "manual";


interface ProjectQuestion {
  type: "theory" | "coding";
  text: string;
  languages?: string[];
  timerMinutes?: number;
}


// ─── Constants ─────────────────────────────────────────────────────────────────
const NOTICE_PERIOD_OPTIONS = ["Immediate", "0-15 days", "15-30 days", "30-60 days", "60+ days"];
const emailRegex = /^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;
const phoneRegex = /^[6-9]\d{9}$/;

// ─────────────────────────────────────────────────────────────────────────────
// RE-EVALUATION: fields to clear when starting a fresh evaluation cycle.
// Only round-specific interview/evaluation lifecycle data is listed here —
// core candidate profile fields (name, email, phone, resume, experience,
// location, designation, CTC, notice period, project) are never touched.
// ─────────────────────────────────────────────────────────────────────────────
const RESET_INTERVIEW_CYCLE_DATA: Record<string, any> = {
  // Resume Review
  resumePanelUid: null, resumePanelName: null, resumePanelEmail: null,
  resumeAssignedByEmail: null, resumeAssignedByUid: null,
  resumeFeedback: '', resumeHRFeedback: '', resumePanelFeedback: null, resumePanelDecision: null,
  resumeHoldFeedback: null, resumeReviewPrevStatus: null,
  resumeReviewedByEmail: null, resumeReviewedByUid: null, resumeReviewedByName: null,

  // Screening Round / L1 (AI or manual interview)
  l1InterviewType: null,
  l1ScheduledDate: null, l1TimeSlot: null, l1SchedulingNotes: null,
  l1PanelUid: null, l1PanelName: null, l1PanelEmail: null,
  l1InterviewerUid: null, l1InterviewerName: null, l1InterviewerEmail: null,
  l1Feedback: null,
  l1HoldFeedback: null, l1PrevStatus: null,
  l1AIInterviewToken: null, l1AIInterviewUrl: null, l1AIInterviewSentAt: null,
  l1AIStatus: null,
  l1AIScore: null, l1AITechnicalScore: null, l1AICommunicationScore: null,
  l1AIBodyLanguageScore: null, l1AIEyeContactScore: null,
  l1AISummary: '', l1AIFeedback: '', l1AIRecommendation: null,
  l1AIStrengths: [], l1AIImprovements: [],
  l1AIAnsweredCount: null, l1AITotalQuestions: null,
  l1AISuspicionFlags: [], l1AIGazeBreakdown: null, l1AIIntegrityStatus: null,
  l1AIQuestions: [], l1AITranscripts: [], l1AITimings: [],
  l1AIVideoAnalysisSource: null, l1AIEvaluationStatus: null,
  l1AIVideoUrl: '', l1AICodeAnswer: '',
  l1AIExpiredReason: null, l1AIExpiredAt: null,
  l1RescheduleUsed: false,
  l1PreviousScheduledDate: null, l1PreviousTimeSlot: null,
  l1RescheduledBy: null, l1RescheduledAt: null,

  // L1 Technical Round (l2)
  l2ScheduledDate: null, l2TimeSlot: null, l2SchedulingNotes: null,
  l2PanelUid: null, l2PanelName: null, l2PanelEmail: null,
  l2InterviewerUid: null, l2InterviewerName: null, l2InterviewerEmail: null,
  l2Feedback: null,
  l2HoldFeedback: null, l2PrevStatus: null,

  // L2 Manager Round — status was previously NEVER reset on re-evaluation
  l2ManagerStatus: 'Locked',
  l2ManagerScheduledDate: null, l2ManagerTimeSlot: null, l2ManagerSchedulingNotes: null,
  l2ManagerPanelUid: null, l2ManagerPanelName: null, l2ManagerPanelEmail: null,
  l2ManagerInterviewerUid: null, l2ManagerInterviewerName: null, l2ManagerInterviewerEmail: null,
  l2ManagerFeedback: null,
  l2ManagerHoldFeedback: null, l2ManagerPrevStatus: null,

  // HR Round
  hrScheduledDate: null, hrTimeSlot: null, hrSchedulingNotes: null,
  hrInterviewerEmail: null, hrInterviewerUid: null,
  hrFeedback: null,
  hrHoldFeedback: null, hrPrevStatus: null,

  // Offer Stage
  offerFeedback: null,
  offerHoldFeedback: null, offerPrevStatus: null,
};
// ─── AI Scoring helper (unchanged) ────────────────────────────────────────────
async function computeMatchScore(
  resumeFile: { data: string; type: string } | null,
  project: any,
  formData: any,
  role: string | null,
  toast: any
): Promise<{ matchScore: number; matchSummary: string }> {
  if (!resumeFile?.data) {
    return { matchScore: 0, matchSummary: "No resume uploaded — AI scoring could not be performed." };
  }
  if (!project) {
    return { matchScore: 0, matchSummary: "No project selected — AI scoring requires a Job Requisition." };
  }


  try {
    const hasManualText = !!project.jdFileData?.trim() && project.jdFileType === 'manual';
    const hasJdText = !!project.jdText?.trim();
    const hasJdFile = !!project.jdFileDataB64;
    const hasJdFileData = !!project.jdFileData && project.jdFileType !== 'manual';


    if (!hasManualText && !hasJdText && !hasJdFile && !hasJdFileData) {
      return {
        matchScore: 0,
        matchSummary: "This project has no Job Description. Please add a JD to the project before scoring.",
      };
    }


    toast({ title: "🤖 AI Scoring", description: "Analyzing resume against job requirements…" });


    const resolvedJdText =
      project.jdText?.trim() ||
      (project.jdFileType === 'manual' ? project.jdFileData?.trim() : '') ||
      '';


    const resolvedJdFile =
      project.jdFileDataB64 ||
      (project.jdFileType !== 'manual' ? project.jdFileData : '') ||
      '';


    const resolvedJdType =
      project.jdFileType && project.jdFileType !== 'manual'
        ? project.jdFileType
        : 'application/pdf';


    const result = await candidateMatchScoring({
      jdText: resolvedJdText || undefined,
      jdFileDataB64: resolvedJdFile || undefined,
      jdFileType: resolvedJdFile ? resolvedJdType : undefined,
      resumeFileDataB64: resumeFile.data,
      resumeFileType: resumeFile.type,
      candidateProfile: {
        experience: formData.experience || '',
        currentCtc: formData.currentCtc || '',
        expectedCtc: formData.expectedCtc || '',
        noticePeriod: formData.noticePeriod || '',
        currentLocation: formData.currentLocation || '',
        isComfortableOnsite: formData.isComfortableOnsite || '',
        designation: formData.candidateDesignation || '',
      },
    });


    const score = typeof result.matchScore === "number" ? result.matchScore : 0;
    const summary = result.summary?.trim() || `Match score: ${score}%`;


    return { matchScore: score, matchSummary: summary };
  } catch (err) {
    console.error("❌ AI scoring failed:", err);
    return {
      matchScore: 0, matchSummary:
        "AI scoring could not be completed because the resume or JD content exceeded the supported size limit."
    };
  }
}


// ─── Interview mode toggle (unchanged) ────────────────────────────────────────
function InterviewModeToggle({
  value,
  onChange,
}: {
  value: InterviewMode;
  onChange: (v: InterviewMode) => void;
}) {
  return (
    <div className="flex rounded-lg border overflow-hidden">
      <button
        type="button"
        onClick={() => onChange("ai")}
        className={cn(
          "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors",
          value === "ai"
            ? "bg-primary text-primary-foreground"
            : "bg-background text-muted-foreground hover:bg-muted"
        )}
      >
        <Bot className="h-4 w-4" />
        AI Interview
      </button>
      <button
        type="button"
        onClick={() => onChange("manual")}
        className={cn(
          "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors border-l",
          value === "manual"
            ? "bg-primary text-primary-foreground"
            : "bg-background text-muted-foreground hover:bg-muted"
        )}
      >
        <ClipboardList className="h-4 w-4" />
        Manual Interview
      </button>
    </div>
  );
}


// ─── Project questions preview (unchanged) ────────────────────────────────────
function ProjectQuestionsPreview({ questions }: { questions: ProjectQuestion[] }) {
  if (!questions || questions.length === 0) {
    return (
      <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground text-center">
        No interview questions defined for this project.
      </div>
    );
  }


  const theoryQs = questions.filter(q => q.type === "theory");
  const codingQs = questions.filter(q => q.type === "coding");


  return (
    <div className="rounded-md border bg-muted/30 divide-y">
      <div className="px-4 py-2.5 flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-semibold">Interview Questions for this Project</span>
        <span className="ml-auto text-xs text-muted-foreground">{questions.length} question{questions.length !== 1 ? "s" : ""}</span>
      </div>
      <div className="px-4 py-3 space-y-3">
        {theoryQs.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wide">
              <AlignLeft className="h-3 w-3" /> Theory
            </div>
            {theoryQs.map((q, i) => (
              <div key={i} className="flex gap-2.5 text-sm">
                <span className="shrink-0 font-mono text-xs text-muted-foreground mt-0.5">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span>{q.text}</span>
              </div>
            ))}
          </div>
        )}
        {codingQs.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wide">
              <Code2 className="h-3 w-3 text-blue-500" /> Coding
            </div>
            {codingQs.map((q, i) => (
              <div key={i} className="rounded-md bg-blue-50 border border-blue-200 p-3 space-y-1.5">
                <div className="flex gap-2.5 text-sm">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground mt-0.5">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{q.text}</span>
                </div>
                <div className="flex flex-wrap gap-3 pl-7 text-xs text-blue-700">
                  {q.languages && q.languages.length > 0 && (
                    <span>
                      Languages:{" "}
                      {q.languages.map((l, li) => (
                        <span key={l} className="font-medium">
                          {l}{li < q.languages!.length - 1 ? ", " : ""}
                        </span>
                      ))}
                    </span>
                  )}
                  {q.timerMinutes != null && (
                    <span>Timer: <span className="font-medium">{q.timerMinutes} min</span></span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Candidate photo: resize in the browser so the Firestore doc stays small ──
const PHOTO_MAX_INPUT_BYTES = 5 * 1024 * 1024;           // original file limit (5 MB)
const PHOTO_MAX_SIDE = 400;                       // longest side after resize (px)
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function resizePhoto(file: File): Promise<{ name: string; type: string; data: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) { URL.revokeObjectURL(url); reject(new Error('Could not process the photo.')); return; }
      ctx.fillStyle = '#ffffff';                         // PNG transparency -> white
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      resolve({ name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', data: dataUrl.split(',')[1] });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be read.')); };
    img.src = url;
  });
}

function openOrDownloadResume(
  resumeFile: { name: string; type: string; data: string },
  mode: 'view' | 'download'
) {
  const bytes = atob(resumeFile.data);
  const arr = new Uint8Array(bytes.length).map((_, i) => bytes.charCodeAt(i));
  const blob = new Blob([arr], { type: resumeFile.type || 'application/pdf' });
  const url = URL.createObjectURL(blob);
  if (mode === 'view' && resumeFile.type?.includes('pdf')) {
    window.open(url, '_blank');
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = resumeFile.name || 'resume';
    a.click();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RE-EVALUATION BANNER — rendered only when isReEvaluation === true
// ─────────────────────────────────────────────────────────────────────────────
function ReEvaluationBanner({ candidate }: { candidate: any }) {
  function deriveRejectedStage(c: any): string {
    if ((c.resumeReviewStatus ?? '').toLowerCase() === 'rejected') return 'Resume Review';
    if ((c.l1Status ?? '').toLowerCase() === 'rejected') return 'Screening';
    if ((c.l2Status ?? '').toLowerCase() === 'rejected') return 'L1 Interview';
    if ((c.hrStatus ?? '').toLowerCase() === 'rejected') return 'L2 Interview';
    if ((c.offerStatus ?? '').toLowerCase() === 'rejected') return 'HR Round';
    if ((c.newOfferStatus ?? '').toLowerCase() === 'rejected') return 'Offer';
    return c.rejectedStage || 'a previous stage';
  }


  return (
    <div className="space-y-2 mb-2">
      {/* Primary mode banner */}
      <div className="flex items-start gap-3 rounded-lg border border-blue-300 bg-blue-50 px-4 py-3">
        <RotateCcw className="h-5 w-5 text-blue-600 mt-0.5 shrink-0" />
        <div>
          <p className="text-sm font-semibold text-blue-800">
            Re-Evaluation Mode – Candidate previously rejected and currently under review.
          </p>
          <p className="text-xs text-blue-600 mt-0.5">
            All previously submitted information has been prefilled. Update any fields if needed,
            then submit to return this candidate to the active pipeline.
          </p>
        </div>
      </div>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────────────
// MAIN COMPONENT
// All original CandidateEvaluation code is preserved verbatim below.
// Re-evaluation additions are clearly marked with: // ── RE-EVAL EXTENSION ──
// ─────────────────────────────────────────────────────────────────────────────
export default function CandidateEvaluation() {
  const { user, role, name: loggedInName } = useAuth();
  const [projects, setProjects] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingExtracting, setIsLoadingExtracting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { toast } = useToast();
  const router = useRouter();


  // ── NEW: interview mode state ───────────────────────────────────────────────
  const [interviewMode, setInterviewMode] = useState<InterviewMode>("ai");


  const [formData, setFormData] = useState({
    candidateName: "",
    candidateEmail: "",
    phoneNumber: "",
    currentLocation: "",
    permanentLocation: "",
    experience: "",
    candidateDesignation: "",
    currentCtc: "",
    expectedCtc: "",
    projectId: "",
    role: "",
    location: "",
    noticePeriod: "",
    isComfortableOnsite: "",
    comments: "",
    reportingManagerName: "",
    reportingManagerEmail: "",
    resumeFile: null as { name: string; type: string; data: string } | null,
    candidatePhoto: null as { name: string; type: string; data: string } | null,  // optional
  });


  // ── RE-EVAL EXTENSION: detect ?reEvaluate=<candidateId> query param ─────────
  const searchParams = useSearchParams();
  const reEvalCandidateId = searchParams.get("reEvaluate");
  const isReEvaluation = !!reEvalCandidateId;

  // ── EDIT PROFILE EXTENSION: detect ?editProfile=<candidateId> query param ───
  const editProfileCandidateId = searchParams.get("editProfile");
  const isEditProfile = !!editProfileCandidateId;

  const [reEvalCandidate, setReEvalCandidate] = useState<any>(null);
  const [reEvalLoading, setReEvalLoading] = useState(isReEvaluation);
  const [reEvalNotFound, setReEvalNotFound] = useState(false);
  // ── FIX: moved up here (was previously declared just above the
  //     `reEvalNotFound` early-return block, i.e. AFTER a conditional
  //     `return` in this component). Because `reEvalLoading` starts `true`
  //     whenever `isReEvaluation` is true, the very first render hit that
  //     early return and never reached the old `useState` line — so the
  //     setter was never initialized in that render's closure. When the
  //     useEffect below later called `setExistingResumeUploadedAt(...)`,
  //     it threw "Cannot access before initialization" (a TDZ error) and
  //     was also a Rules-of-Hooks violation (a hook conditionally skipped).
  //     Declaring it here, before any early returns, fixes both issues.
  const [existingResumeUploadedAt, setExistingResumeUploadedAt] = useState<string>('');

  useEffect(() => {
    const targetId = reEvalCandidateId || editProfileCandidateId;
    if (!targetId) return;

    (async () => {
      try {
        const snap = await getDoc(doc(db, "candidates", targetId));
        if (!snap.exists()) { setReEvalNotFound(true); setReEvalLoading(false); return; }
        const data = snap.data();
        setReEvalCandidate({ id: snap.id, ...data });
        setExistingResumeUploadedAt(
          data.createdDate?.seconds
            ? new Date(data.createdDate.seconds * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
            : ''
        );
        setFormData({
          candidateName: data.candidateName ?? "",
          candidateEmail: data.candidateEmail ?? "",
          phoneNumber: data.phoneNumber ?? "",
          currentLocation: data.currentLocation ?? "",
          permanentLocation: data.permanentLocation ?? "",
          experience: String(data.experience ?? ""),
          candidateDesignation: data.candidateDesignation ?? "",
          currentCtc: String(data.currentCtc ?? ""),
          expectedCtc: String(data.expectedCtc ?? ""),
          projectId: data.jobRequisitionId ?? data.projectId ?? "",
          role: data.role ?? "",
          location: data.projectLocation ?? data.location ?? "",
          noticePeriod: data.noticePeriod ?? "",
          isComfortableOnsite: data.isComfortableOnsite ?? "",
          comments: data.comments ?? "",
          reportingManagerName: data.reportingManagerName ?? "",
          reportingManagerEmail: data.reportingManagerEmail ?? "",
          resumeFile: data.resumeFile
            ? data.resumeFile
            : data.resumeData
              ? { name: data.resumeName ?? "resume", type: data.resumeType ?? "application/pdf", data: data.resumeData }
              : null,
          candidatePhoto: data.candidatePhoto ?? null,
        });

        if (reEvalCandidateId) {
          await addDoc(collection(db, "candidate_history"), {
            candidateId: snap.id,
            event: "Re-Evaluation Started",
            stage: "Sourcing",
            performedByUid: "", performedByName: "", performedByEmail: "",
            timestamp: serverTimestamp(),
            note: "Candidate opened for re-evaluation from the Rejected Candidates module.",
          });
        }
      } catch (err) {
        console.error("Failed to load candidate:", err);
        toast({ variant: "destructive", title: "Error", description: "Could not load candidate data." });
      } finally {
        setReEvalLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reEvalCandidateId, editProfileCandidateId]);

  // ── Fetch projects ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!role || !user) { setProjects([]); return; }


    let q: any;
    if (role === "admin" || role === "hr") {
      q = query(collection(db, "job_requisitions"), where("status", "==", "Active"));
    } else if (role === "agency") {
      q = query(
        collection(db, "job_requisitions"),
        where("status", "==", "Active"),
        where("assignedAgencies", "array-contains", user.uid)
      );
    }
    if (!q) return;


    const unsub = onSnapshot(q, (snap: any) => {
      setProjects(snap.docs.map((d: any) => ({ ...d.data(), id: d.id })));
    });
    return () => unsub();
  }, [role, user]);


  // ── Input change handler ────────────────────────────────────────────────────
  const handleInputChange = (field: string, value: string) => {
    let processed = value;
    if (field === "phoneNumber") processed = value.replace(/[^0-9]/g, "").slice(0, 10);


    setFormData(prev => ({ ...prev, [field]: processed }));


    if (field === "projectId") {
      const project = projects.find((p: any) => p.id === value);
      if (project && value && value !== "none") {
        setFormData(prev => ({
          ...prev,
          projectId: value,
          role: (project.roles || []).join(", ") || project.jobRole || "",
          location: (project.locations || []).join(", ") || project.location || "",
        }));
      } else {
        setFormData(prev => ({ ...prev, projectId: value === "none" ? "none" : "", role: "", location: "" }));
      }
      // Reset to AI mode whenever the project changes
      setInterviewMode("ai");
    }


    if (errors[field]) setErrors(prev => ({ ...prev, [field]: "" }));
  };


  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;


    if (file.size > 1 * 1024 * 1024) {
      setErrors(prev => ({
        ...prev,
        resumeFile: `File too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is 1 MB.`,
      }));
      e.target.value = '';
      return;
    }


    const allowedTypes = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    if (!allowedTypes.includes(file.type)) {
      setErrors(prev => ({
        ...prev,
        resumeFile: 'Invalid file type. Only PDF and DOCX files are accepted.',
      }));
      e.target.value = '';
      return;
    }


    setErrors(prev => ({ ...prev, resumeFile: "" }));
    setIsLoadingExtracting(true);
    setExistingResumeUploadedAt('');

    setFormData(prev => ({
      ...prev,
      resumeFile: { name: file.name, type: file.type, data: "" },
    }));


    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = (reader.result as string).split(",")[1];
      setFormData(prev => ({ ...prev, resumeFile: { name: file.name, type: file.type, data: base64 } }));


      try {
        const extracted = await candidateResumeExtraction({
          fileName: file.name,
          fileType: file.type,
          fileDataB64: base64,
        });


        setFormData(prev => ({
          ...prev,
          candidateName: prev.candidateName || extracted.candidateName || "",
          candidateEmail: prev.candidateEmail || extracted.candidateEmail || "",
          phoneNumber: prev.phoneNumber || extracted.phoneNumber || "",
          currentLocation: prev.currentLocation || extracted.currentLocation || "",
          permanentLocation: prev.permanentLocation || extracted.permanentLocation || "",
          candidateDesignation: prev.candidateDesignation || extracted.candidateDesignation || "",
          experience: prev.experience || String(extracted.experience ?? ""),
          currentCtc: prev.currentCtc || extracted.currentCtc || "",
          expectedCtc: prev.expectedCtc || extracted.expectedCtc || "",
          noticePeriod: prev.noticePeriod || extracted.noticePeriod || "",
          isComfortableOnsite: prev.isComfortableOnsite || extracted.isComfortableOnsite || "",
        }));

        toast({ title: "Resume Parsed", description: "Details auto-filled from resume." });
      } catch (err) {
        console.error("❌ Extraction error:", err);
        toast({ variant: "destructive", title: "Extraction Failed", description: String(err) });
      } finally {
        setIsLoadingExtracting(false);
      }
    };
    reader.readAsDataURL(file);
  };


  // ── Candidate photo (optional) ─────────────────────────────────────────────
  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';                                   // allow picking the same file again
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      setErrors(prev => ({ ...prev, candidatePhoto: 'Only JPG, PNG or WEBP images are allowed.' }));
      return;
    }
    if (file.size > PHOTO_MAX_INPUT_BYTES) {
      setErrors(prev => ({ ...prev, candidatePhoto: `Image too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum allowed size is 5 MB.` }));
      return;
    }
    try {
      const photo = await resizePhoto(file);
      setFormData(prev => ({ ...prev, candidatePhoto: photo }));
      setErrors(prev => ({ ...prev, candidatePhoto: '' }));
    } catch (err: any) {
      setErrors(prev => ({ ...prev, candidatePhoto: err?.message || 'Could not process the photo.' }));
    }
  };

  const removePhoto = () => {
    setFormData(prev => ({ ...prev, candidatePhoto: null }));
    setErrors(prev => ({ ...prev, candidatePhoto: '' }));
  };

  // ── Validation ────────────────────────────────────────────────────────────
  const validateForm = () => {
    const e: Record<string, string> = {};
    if (!formData.candidateName.trim()) e.candidateName = "Candidate name is required.";
    if (!formData.candidateEmail.trim() || !emailRegex.test(formData.candidateEmail))
      e.candidateEmail = "A valid email is required.";
    if (!formData.phoneNumber.trim() || !phoneRegex.test(formData.phoneNumber))
      e.phoneNumber = "A valid 10-digit Indian phone number is required.";
    if (!formData.currentLocation.trim()) e.currentLocation = "Current location is required.";
    if (!formData.permanentLocation.trim()) e.permanentLocation = "Permanent location is required.";
    if (!formData.experience) e.experience = "Experience is required.";
    if (!formData.candidateDesignation.trim()) e.candidateDesignation = "Candidate designation is required.";
    if (!formData.currentCtc) e.currentCtc = "Current CTC is required.";
    if (!formData.expectedCtc) e.expectedCtc = "Expected CTC is required.";
    if (!formData.noticePeriod) e.noticePeriod = "Notice period is required.";
    if (!formData.isComfortableOnsite) e.isComfortableOnsite = "This field is required.";
    if (!formData.resumeFile) e.resumeFile = "Resume is mandatory.";
    if (!formData.reportingManagerName.trim()) e.reportingManagerName = "Reporting manager name is required.";
    if (!formData.reportingManagerEmail.trim() || !emailRegex.test(formData.reportingManagerEmail.trim()))
      e.reportingManagerEmail = "A valid reporting manager email is required.";
    return e;
  };


  // ── Submit ────────────────────────────────────────────────────────────────
  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (isLoadingExtracting) {
      toast({ title: "Please wait", description: "Resume is still being extracted…" });
      return;
    }
    const formErrors = validateForm();
    if (Object.keys(formErrors).length > 0) { setErrors(formErrors); return; }

    // ── EDIT PROFILE: update Professional Background fields only, then return ──
    if (isEditProfile && editProfileCandidateId) {
      setIsLoading(true);
      try {
        // ── FIX: read authoritative current state from DB (not stale UI state) ──
        const freshSnap = await getDoc(doc(db, "candidates", editProfileCandidateId));
        const freshData: any = freshSnap.exists() ? freshSnap.data() : {};

        const previousProjectId: string = freshData.jobRequisitionId || freshData.projectId || "";
        const isProjectCleared = !formData.projectId || formData.projectId === "none";
        const newProjectId = isProjectCleared ? "" : formData.projectId;

        const selectedProjectForUpdate = !isProjectCleared
          ? projects.find(p => p.id === formData.projectId) || null
          : null;

        // ── FIX: persist Client Project selection ────────────────────────────────
        const updateFields: any = {
          candidateName: formData.candidateName,
          candidateEmail: formData.candidateEmail.trim().toLowerCase(),
          phoneNumber: formData.phoneNumber,
          currentLocation: formData.currentLocation,
          permanentLocation: formData.permanentLocation,
          experience: formData.experience,
          candidateDesignation: formData.candidateDesignation,
          currentCtc: formData.currentCtc,
          expectedCtc: formData.expectedCtc,
          noticePeriod: formData.noticePeriod,
          isComfortableOnsite: formData.isComfortableOnsite,
          reportingManagerName: formData.reportingManagerName.trim(),
          reportingManagerEmail: formData.reportingManagerEmail.trim().toLowerCase(),
          candidatePhoto: formData.candidatePhoto ?? null,
          lastUpdated: serverTimestamp(),
          jobRequisitionId: isProjectCleared ? null : newProjectId,
          projectName: isProjectCleared
            ? "—"
            : (selectedProjectForUpdate?.projectName ?? "—"),
        };
        if (formData.resumeFile?.data) {
          updateFields.resumeFile = formData.resumeFile;
        }

        // ── FIX: strict, backend-verified trigger for AI re-score ───────────────
        // Genuine stage check: l1Status === 'Locked' means the candidate has not
        // left Resume Review yet (it flips away only when Resume Review is Accepted).
        const isGenuinelyInResumeReview = freshData.l1Status === 'Locked';
        const wasProjectPreviouslyEmpty = !previousProjectId;
        const isNewProjectNowSelected = !isProjectCleared && !!selectedProjectForUpdate;

        const shouldRecalculateAiScore =
          isGenuinelyInResumeReview &&
          wasProjectPreviouslyEmpty &&
          isNewProjectNowSelected;

        if (shouldRecalculateAiScore) {
          // Reuses the EXISTING AI scoring function/algorithm — unchanged.
          const { matchScore, matchSummary } = await computeMatchScore(
            updateFields.resumeFile?.data ? updateFields.resumeFile : formData.resumeFile,
            selectedProjectForUpdate,
            formData,
            role,
            toast
          );
          updateFields.matchScore = matchScore;
          updateFields.matchSummary = matchSummary;
          updateFields.aiScore = matchScore;
        }

        await updateDoc(doc(db, "candidates", editProfileCandidateId), updateFields);

        await addDoc(collection(db, "candidate_history"), {
          candidateId: editProfileCandidateId,
          event: "Professional Background Updated",
          stage: "Professional Background",
          performedByUid: user?.uid || '',
          performedByName: loggedInName || '',
          performedByEmail: user?.email || '',
          timestamp: serverTimestamp(),
          note: shouldRecalculateAiScore
            ? `Client Project assigned (${selectedProjectForUpdate?.projectName || newProjectId}) and AI Resume Score recalculated by ${loggedInName || user?.email}.`
            : `Missing professional background fields completed by ${loggedInName || user?.email}.`,
        });

        toast({
          title: shouldRecalculateAiScore ? "✅ Professional Background Updated — AI Score Recalculated" : "✅ Professional Background Updated",
        });
        router.push(`/candidates/${editProfileCandidateId}`);
      } catch (error: any) {
        console.error("Edit Profile Submission Error:", error);
        toast({ variant: "destructive", title: "Update Failed", description: error.message });
      } finally {
        setIsLoading(false);
      }
      return;
    }

    setIsLoading(true);
    try {
      const emailLower = formData.candidateEmail.trim().toLowerCase();

      // ── RE-EVAL EXTENSION: skip duplicate email check for re-evaluation ──────
      if (!isReEvaluation) {
        const dupSnap = await getDocs(query(collection(db, "candidates"), where("candidateEmail", "==", emailLower)));
        if (!dupSnap.empty) {
          toast({ variant: "destructive", title: "Duplicate Candidate", description: "A candidate with this email already exists." });
          setIsLoading(false);
          return;
        }
      }
      // ── END RE-EVAL EXTENSION ────────────────────────────────────────────────


      const selectedProject =
        formData.projectId && formData.projectId !== "none"
          ? projects.find(p => p.id === formData.projectId) || null
          : null;


      let matchScore = 0;
      let matchSummary = "No project selected — AI scoring skipped.";


      if (selectedProject) {
        const result = await computeMatchScore(
          formData.resumeFile,
          selectedProject,
          formData,
          role,
          toast
        );
        matchScore = result.matchScore;
        matchSummary = result.matchSummary;
        toast({ title: "✅ AI Scoring Complete", description: `Match score: ${matchScore}%` });
      } else {
        toast({ title: "ℹ️ Scoring Skipped", description: "Project not selected — AI scoring not performed." });
      }


      // ── Auto-advance only applies in AI mode ──────────────────────────────
      const autoAdvance = interviewMode === "ai" && selectedProject && matchScore >= 80;


      // ✅ NEW — generate a token/url for manual mode too
      // const isManualWithProject = interviewMode === "manual" && !!selectedProject;
      const isManualWithProject = interviewMode === "manual" && !!selectedProject && matchScore >= 80;

      let l1Token = '';
      let l1Url = '';


      // ✅ CHANGED — was only inside autoAdvance, now also covers manual mode
      if (autoAdvance || isManualWithProject) {
        l1Token = globalThis.crypto.randomUUID();
        // const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://smart-hire-six.vercel.app';
        const baseUrl = getBaseUrl();
        l1Url = `${baseUrl}/interview/${l1Token}`;
      }


      // Copy of the AI Screening Round email for the HR and the reporting manager
      const notifyHrAndManager = async (send: (p: any) => Promise<any>, candId: string) => {
        const recipients = Array.from(new Set(
          [user?.email || '', formData.reportingManagerEmail.trim()]
            .map(e => e.toLowerCase())
            .filter(e => e.includes('@') && e !== formData.candidateEmail.trim().toLowerCase())
        ));
        for (const to of recipients) {
          try {
            await send({
              candidateName: formData.candidateName,
              candidateEmail: to,
              jobRole: formData.candidateDesignation,
              experience: String(formData.experience || ''),
              location: formData.currentLocation || '',
              interviewerName: loggedInName || '',
              interviewerEmail: user?.email || '',
              interviewDate: new Date().toISOString().split('T')[0],
              interviewTime: 'Anytime within 48 hours',
              schedulingNotes: 'The AI interview link has been sent to the candidate. The link is valid for 48 hours.',
              interviewFeedback: '',
              stage: 'AI Screening Round',
              senderRole: 'hr',
              emailType: 'interview_scheduled',
              candidateId: candId,
              threadMessageId: '',
            });
          } catch (err) {
            console.error('HR / manager notification failed for', to, err);
          }
        }
      };

      const { projectId, ...rest } = formData;


      const candidateData: any = {
        ...rest,
        candidateEmail: emailLower,
        reportingManagerName: formData.reportingManagerName.trim(),
        reportingManagerEmail: formData.reportingManagerEmail.trim().toLowerCase(),
        candidateDesignation: formData.candidateDesignation.trim() || "N/A",
        matchScore,
        matchSummary,
        aiScore: matchScore,
        interviewMode,
        projectName: selectedProject?.projectName || "—",
        projectQuestions: selectedProject?.questions || [],
        projectLocation: selectedProject?.location || (selectedProject?.locations || []).join(", ") || formData.location || "—",
        createdDate: serverTimestamp(),
        createdBy: user?.uid,
        createdByEmail: user?.email || '',
        createdByRole: role,


        // ✅ CHANGED — manual mode gets Scheduled too, not Locked
        resumeReviewStatus: (autoAdvance || isManualWithProject) ? "Accepted" : "Pending",
        l1Status: autoAdvance
          ? "Scheduled"
          : isManualWithProject
            ? "Scheduled"
            : "Locked",
        l2Status: "Locked",
        hrStatus: "Locked",
        offerStatus: "Locked",
        finalStatus: "In Progress",
        status: "Submitted",


        // ✅ CHANGED — autoAdvance fields (same as before)
        ...(autoAdvance && {
          l1InterviewType: 'ai',
          l1ScheduledDate: new Date().toISOString().split('T')[0],
          l1AIInterviewToken: l1Token,
          l1AIInterviewUrl: l1Url,
          l1InterviewerName: loggedInName || user?.displayName || '',
          l1InterviewerEmail: user?.email || '',
          resumeReviewedByEmail: user?.email || '',
          resumeReviewedByName: loggedInName || user?.displayName || '',
          resumeFeedback: `Auto-advanced: AI match score ${matchScore}% ≥ 80%`,
        }),


        // ✅ NEW — manual mode fields stored on candidate doc
        ...(isManualWithProject && {
          l1InterviewType: 'manual',
          l1ScheduledDate: new Date().toISOString().split('T')[0],
          l1AIInterviewToken: l1Token,
          l1AIInterviewUrl: l1Url,
          l1AIInterviewSentAt: new Date(),
          l1InterviewerName: loggedInName || user?.displayName || '',
          l1InterviewerEmail: user?.email || '',
          resumeReviewedByEmail: user?.email || '',
          resumeReviewedByName: loggedInName || user?.displayName || '',
          resumeFeedback: `Auto-accepted: Manual interview mode selected`,
        }),
      };


      if (role === "agency") {
        candidateData.jobRequisitionId = selectedProject?.id || null;
        candidateData.agencyName = loggedInName;
      } else if (selectedProject) {
        candidateData.jobRequisitionId = selectedProject.id;
      }


      // ── RE-EVAL EXTENSION: update existing doc instead of creating new one ───
      let savedCandidateId: string;


      if (isReEvaluation && reEvalCandidateId) {
        // Update the existing candidate document in-place (preserves ID + history).
        //
        // ── FIX: isolate the new evaluation cycle from old interview data ──────
        // updateDoc() only merges the fields it's given — it never clears fields
        // that already exist on the document. RESET_INTERVIEW_CYCLE_DATA is
        // spread FIRST so every round-specific field from the previous cycle is
        // explicitly nulled/cleared, and `candidateData` is spread AFTER it so
        // any fresh values computed for THIS submission (new match score, new
        // resumeReviewStatus/l1Status, and — for auto-advance/manual candidates —
        // freshly generated l1AIInterviewToken/Url/SentAt) always take
        // precedence over the reset defaults.
        //
        // Nothing is deleted from Firestore: the previous ai_interviews document
        // (keyed by its own token) and every candidate_history entry are left
        // completely untouched, so the prior evaluation stays fully available
        // for audit under Candidate History.
        const reEvalUpdateFields = {
          ...RESET_INTERVIEW_CYCLE_DATA,
          ...candidateData,
          // Clear rejection metadata
          rejectedStage: null,
          rejectionReason: null,
          rejectionDate: null,
          rejectedByName: null,
          rejectedByEmail: null,
          rejectedByUid: null,
          // Audit fields
          reEvaluatedAt: serverTimestamp(),
          reEvaluatedByUid: user?.uid || '',
          reEvaluatedByName: loggedInName || '',
          reEvaluatedByEmail: user?.email || '',
        };
        await updateDoc(doc(db, "candidates", reEvalCandidateId), reEvalUpdateFields);
        savedCandidateId = reEvalCandidateId;
      } else {
        // ── ORIGINAL PATH: create a new candidate document (unchanged) ─────────
        const newDocRef = await addDoc(collection(db, "candidates"), candidateData);
        savedCandidateId = newDocRef.id;
      }
      // ── END RE-EVAL EXTENSION ────────────────────────────────────────────────


      // ── AI mode: create ai_interviews doc + send email (UNCHANGED) ─────────
      if (autoAdvance && l1Token) {
        const resumeText = [
          `Name: ${formData.candidateName}`,
          `Role: ${formData.candidateDesignation}`,
          `Experience: ${formData.experience} years`,
          `Notice Period: ${formData.noticePeriod || ''}`,
        ].filter(Boolean).join('\n');


        const jobDescription =
          selectedProject?.jdText?.trim() ||
          (selectedProject?.jdFileType === 'manual' ? selectedProject?.jdFileData?.trim() : '') ||
          `Role: ${formData.candidateDesignation}`;


        const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);


        await addDoc(collection(db, 'ai_interviews'), {
          token: l1Token,
          candidateId: savedCandidateId,
          candidateName: formData.candidateName,
          candidateEmail: emailLower,
          jobRole: formData.candidateDesignation,
          resumeText,
          jobDescription,
          scheduledByUid: user?.uid || '',
          scheduledByName: loggedInName || '',
          status: 'pending',
          createdAt: serverTimestamp(),
          expiresAt,
          interviewUrl: l1Url,
          interviewMode: 'ai',
          projectQuestions: selectedProject?.questions || [],
        });


        try {
          const { sendInterviewEmail } = await import('@/ai/flows/send-interview-email-flow');
          const emailResult = await sendInterviewEmail({
            candidateName: formData.candidateName,
            candidateEmail: emailLower,
            jobRole: formData.candidateDesignation,
            experience: String(formData.experience || ''),
            location: formData.currentLocation || '',
            interviewerName: loggedInName || '',
            interviewerEmail: user?.email || '',
            interviewDate: new Date().toISOString().split('T')[0],
            interviewTime: 'Anytime within 48 hours',
            schedulingNotes: `Your AI interview link: ${l1Url}\n\nPlease complete within 48 hours.`,
            interviewFeedback: '',
            stage: 'AI Screening Round',
            senderRole: 'hr',
            emailType: 'interview_scheduled',
            candidateId: savedCandidateId,
            threadMessageId: '',
            interviewLink: l1Url,
          });
          await notifyHrAndManager(sendInterviewEmail, savedCandidateId);
          if (!emailResult.success) {
            toast({
              variant: "destructive",
              title: "Interview Scheduled, Email Not Sent",
              description: "The candidate was scheduled, but the invitation email failed to deliver. Check SMTP configuration or resend manually.",
            });
          }
        } catch (emailErr) {
          console.error('Auto-advance email failed:', emailErr);
          toast({
            variant: "destructive",
            title: "Interview Scheduled, Email Not Sent",
            description: "The candidate was scheduled, but the invitation email failed to deliver.",
          });
        }


        toast({
          title: "🚀 Auto-Advanced to L1!",
          description: `Score ${matchScore}% ≥ 80% — AI interview link sent to ${formData.candidateName}.`,
        });
      }


      // ✅ NEW BLOCK — Manual mode: create ai_interviews doc with project questions
      else if (isManualWithProject && l1Token) {
        const resumeText = [
          `Name: ${formData.candidateName}`,
          `Role: ${formData.candidateDesignation}`,
          `Experience: ${formData.experience} years`,
          `Notice Period: ${formData.noticePeriod || ''}`,
        ].filter(Boolean).join('\n');


        const jobDescription =
          selectedProject?.jdText?.trim() ||
          (selectedProject?.jdFileType === 'manual' ? selectedProject?.jdFileData?.trim() : '') ||
          `Role: ${formData.candidateDesignation}`;


        const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);


        await addDoc(collection(db, 'ai_interviews'), {
          token: l1Token,
          candidateId: savedCandidateId,
          candidateName: formData.candidateName,
          candidateEmail: emailLower,
          jobRole: formData.candidateDesignation,
          resumeText,
          jobDescription,
          scheduledByUid: user?.uid || '',
          scheduledByName: loggedInName || '',
          status: 'pending',
          createdAt: serverTimestamp(),
          expiresAt,
          interviewUrl: l1Url,
          interviewMode: 'manual',
          projectQuestions: selectedProject?.questions || [],
        });


        try {
          const { sendInterviewEmail } = await import('@/ai/flows/send-interview-email-flow');
          const emailResult = await sendInterviewEmail({
            candidateName: formData.candidateName,
            candidateEmail: emailLower,
            jobRole: formData.candidateDesignation,
            experience: String(formData.experience || ''),
            location: formData.currentLocation || '',
            interviewerName: loggedInName || '',
            interviewerEmail: user?.email || '',
            interviewDate: new Date().toISOString().split('T')[0],
            interviewTime: 'Anytime within 48 hours',
            schedulingNotes: `Your AI interview link: ${l1Url}\n\nPlease complete within 48 hours.`,
            interviewFeedback: '',
            stage: 'AI Screening Round',
            senderRole: 'hr',
            emailType: 'interview_scheduled',
            candidateId: savedCandidateId,
            threadMessageId: '',
            interviewLink: l1Url,
          });
          await notifyHrAndManager(sendInterviewEmail, savedCandidateId);
          if (!emailResult.success) {
            toast({
              variant: "destructive",
              title: "Interview Scheduled, Email Not Sent",
              description: "The candidate was scheduled, but the invitation email failed to deliver. Check SMTP configuration or resend manually.",
            });
          }
        } catch (emailErr) {
          console.error('Auto-advance email failed:', emailErr);
          toast({
            variant: "destructive",
            title: "Interview Scheduled, Email Not Sent",
            description: "The candidate was scheduled, but the invitation email failed to deliver.",
          });
        }


        toast({
          title: "✅ Candidate Submitted (Manual Interview)",
          description: `Interview link sent to ${formData.candidateName}.`,
        });
      }


      // ✅ CHANGED — remaining else (AI mode, score < 80, no project) — same as before
      else {
        toast({
          title: matchScore < 80 && selectedProject
            ? `⚠️ Score ${matchScore}% — Sent for HR Review`
            : isReEvaluation
              ? "✅ Candidate Re-Submitted"
              : "✅ Candidate Submitted",
          description: matchScore < 80 && selectedProject
            ? "Score below 80% — HR will review and decide."
            : isReEvaluation
              ? `${formData.candidateName} has been returned to the active pipeline.`
              : "Candidate profile created successfully.",
        });
      }


      // ── Candidate history event ───────────────────────────────────────────
      await addDoc(collection(db, "candidate_history"), {
        candidateId: savedCandidateId,
        // ── RE-EVAL EXTENSION: record re-submission event ─────────────────────
        ...(isReEvaluation
          ? {
            event: "Re-Evaluation Submitted",
            previousStatus: "Rejected",
            newStatus: "In Progress",
            stage: "Sourcing",
            performedByUid: user?.uid || '',
            performedByName: loggedInName || '',
            performedByEmail: user?.email || '',
            timestamp: serverTimestamp(),
            note: `Candidate re-evaluated and returned to active pipeline by ${loggedInName || user?.email}.`,
          }
          : {
            // ── ORIGINAL PATH: unchanged history write ──────────────────────
            ...candidateData,
          }
        ),
      });


      if (user && loggedInName && role) {
        await logActivity({
          userId: user.uid,
          userName: loggedInName,
          userRole: role,
          action: isReEvaluation
            ? "Re-Evaluation Submitted"
            : autoAdvance
              ? "Candidate Auto-Advanced to L1"
              : interviewMode === "manual"
                ? "Candidate Uploaded (Manual Interview)"
                : "Candidate Uploaded",
          stage: autoAdvance ? "L1 Interview" : "Sourcing",
          targetType: "Candidate",
          targetId: savedCandidateId,
          targetName: candidateData.candidateName,
        });
      }


      router.push("/candidates/history");
    } catch (error: any) {
      console.error("Submission Error:", error);
      toast({ variant: "destructive", title: "Submission Failed", description: error.message });
    } finally {
      setIsLoading(false);
    }
  };


  // ── Derived values ────────────────────────────────────────────────────────
  const isAgency = role === "agency";
  const selectedProject = projects.find(p => p.id === formData.projectId);
  const projectSelected = !!selectedProject;


  const shouldShowFields =
    selectedProject &&
    selectedProject.roles?.length &&
    selectedProject.locations?.length;


  // Parse questions from the selected project
  const projectQuestions: ProjectQuestion[] = (() => {
    if (!selectedProject?.questions) return [];
    return (selectedProject.questions as any[]).map((q: any) => ({
      type: q.type ?? "theory",
      text: q.text ?? "",
      languages: q.languages,
      timerMinutes: q.timerMinutes,
    }));
  })();


  // ── RE-EVAL EXTENSION: loading / not-found guards ────────────────────────
  if (isReEvaluation && reEvalLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (isReEvaluation && reEvalNotFound) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <AlertCircle className="h-12 w-12 text-red-400" />
        <p className="text-lg font-semibold">Candidate not found</p>
        <Button variant="outline" onClick={() => router.push("/candidates/rejected")}>
          Back to Rejected Candidates
        </Button>
      </div>
    );
  }
  // ── END RE-EVAL EXTENSION ────────────────────────────────────────────────


  return (
    <div className="max-w-3xl mx-auto py-8">
      {/*
       * ── RE-EVAL EXTENSION: card border colour changes in re-evaluation mode ──
       * border-t-primary  → new candidate (original)
       * border-t-blue-500 → re-evaluation mode
       * This is the ONLY visual change to the card; all inner content is unchanged.
       */}
      <Card className={cn("shadow-lg border-t-4", isReEvaluation ? "border-t-blue-500" : "border-t-primary")}>
        <CardHeader>
          <div className="flex items-center gap-3 mb-2">
            {/* ── RE-EVAL EXTENSION: swap icon + title in re-evaluation mode ── */}
            {isReEvaluation
              ? <RotateCcw className="w-6 h-6 text-blue-600" />
              : <UserPlus className="w-6 h-6 text-primary" />
            }
            <CardTitle className="text-2xl font-bold">
              {isReEvaluation ? "Re-Evaluate Candidate" : isEditProfile ? "Complete Professional Background" : "New Candidate Profile"}
            </CardTitle>
          </div>
          <CardDescription>
            {isReEvaluation
              ? "Review and update the candidate's information before re-submitting to the active pipeline."
              : "Upload a resume to auto-fill details and run AI match scoring."
            }
          </CardDescription>


          {/* ── RE-EVAL EXTENSION: banner injected below description ─────────── */}
          {isReEvaluation && <ReEvaluationBanner candidate={reEvalCandidate} />}
          {/* ── END RE-EVAL EXTENSION ─────────────────────────────────────────── */}
        </CardHeader>


        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-8">


            {/* ── Resume Upload ──────────────────────────────────────────── */}
            {/* ── Resume Upload ──────────────────────────────────────────── */}
            <div className="space-y-2">
              <Label className="font-bold flex items-center gap-2">
                Upload Resume <Sparkles className="w-4 h-4 text-primary" />
              </Label>

              {/* ── Existing resume actions — shown for re-eval/edit-profile when a
                   resume is already on file, so HR isn't forced to re-upload ── */}
              {formData.resumeFile?.data && (isReEvaluation || isEditProfile) && (
                <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-sm">
                    <span className="font-medium">{formData.resumeFile.name}</span>
                    {existingResumeUploadedAt && (
                      <span className="text-muted-foreground ml-2 text-xs">Uploaded {existingResumeUploadedAt}</span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => openOrDownloadResume(formData.resumeFile!, 'view')}>
                      View
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => openOrDownloadResume(formData.resumeFile!, 'download')}>
                      Download
                    </Button>
                  </div>
                </div>
              )}

              <label
                className={cn(
                  "flex flex-col items-center justify-center w-full h-40 border-2 border-dashed rounded-lg cursor-pointer transition-colors",
                  errors.resumeFile ? "border-red-500" : "",
                  formData.resumeFile ? "bg-green-50/50 border-green-200" : "bg-muted/50 border-border hover:bg-muted"
                )}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) {
                    const syntheticEvent = {
                      target: { files: [file], value: '' },
                    } as unknown as React.ChangeEvent<HTMLInputElement>;
                    handleFileChange(syntheticEvent);
                  }
                }}
              >
                <div className="flex flex-col items-center justify-center pt-5 pb-6 px-4 text-center">
                  {isLoadingExtracting
                    ? <Loader2 className="w-10 h-10 text-primary animate-spin" />
                    : formData.resumeFile
                      ? <FileCheck className="w-10 h-10 text-green-600" />
                      : <Upload className="w-10 h-10 text-muted-foreground mb-2" />
                  }
                  <p className="text-sm text-muted-foreground font-medium">
                    {isLoadingExtracting
                      ? "Extracting details from resume…"
                      : formData.resumeFile
                        ? (isReEvaluation || isEditProfile) ? "Click to replace this resume" : formData.resumeFile.name
                        : "Click to upload or drag and drop (PDF / DOCX)"
                    }
                  </p>
                </div>
                <input type="file" className="hidden" accept=".pdf,.docx" onChange={handleFileChange} disabled={isLoadingExtracting} />
              </label>
              {errors.resumeFile && <p className="text-xs text-red-500">{errors.resumeFile}</p>}
            </div>

            {/* ── Candidate Photo (optional) ──────────────────────────────── */}
            <div className="space-y-2">
              <Label className="font-bold">
                Candidate Photo
                <span className="text-muted-foreground font-normal text-xs ml-1">(optional)</span>
              </Label>
              <div className="flex items-center gap-4">
                <div className={cn(
                  "h-20 w-20 rounded-full border-2 overflow-hidden flex items-center justify-center bg-muted/50 shrink-0",
                  errors.candidatePhoto ? "border-red-500" : "border-border",
                )}>
                  {formData.candidatePhoto?.data
                    ? <img
                      src={`data:${formData.candidatePhoto.type};base64,${formData.candidatePhoto.data}`}
                      alt="Candidate photo"
                      className="h-full w-full object-cover"
                    />
                    : <Camera className="h-7 w-7 text-muted-foreground" />
                  }
                </div>
                <div className="flex flex-col gap-2">
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" asChild>
                      <label className="cursor-pointer">
                        <Upload className="h-4 w-4 mr-1" />
                        {formData.candidatePhoto ? 'Change Photo' : 'Upload Photo'}
                        <input type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} />
                      </label>
                    </Button>
                    {formData.candidatePhoto && (
                      <Button type="button" size="sm" variant="ghost" onClick={removePhoto} className="text-red-600 hover:text-red-700 hover:bg-red-50">
                        <Trash2 className="h-4 w-4 mr-1" /> Remove
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">JPG, PNG or WEBP, up to 5 MB.</p>
                </div>
              </div>
              {errors.candidatePhoto && <p className="text-xs text-red-500">{errors.candidatePhoto}</p>}
            </div>


            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-6">


              {/* ── Project selection ──────────────────────────────────── */}
              <div className="md:col-span-2 space-y-3">


                {isAgency && (
                  <div className="flex items-start gap-2 p-3 rounded-md bg-blue-50 border border-blue-200">
                    <Info className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                    <p className="text-xs text-blue-700">
                      <strong>Only projects assigned to you are shown.</strong> Select a project to auto-fill role
                      and location. If you're not sure, choose "No project / Not sure".
                    </p>
                  </div>
                )}


                {role === "hr" && (
                  <div className="flex items-start gap-2 p-3 rounded-md bg-amber-50 border border-amber-200">
                    <Info className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                    <p className="text-xs text-amber-700">
                      All active projects (created by Admin or HR) are available for selection.
                    </p>
                  </div>
                )}


                <Label htmlFor="project" className="font-bold">
                  Client Project
                  <span className="text-muted-foreground font-normal text-xs ml-1">(optional)</span>
                </Label>


                <Select
                  value={formData.projectId}
                  onValueChange={(v: string) => handleInputChange("projectId", v)}
                >
                  <SelectTrigger id="project" className={cn({ "border-red-500": errors.projectId })}>
                    <SelectValue placeholder="Select a project (optional)…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No project / Not sure</SelectItem>
                    {projects.map((p: any) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.projectName}
                      </SelectItem>
                    ))}
                    {projects.length === 0 && (
                      <div className="px-4 py-2 text-sm text-muted-foreground">
                        {isAgency
                          ? "No projects assigned to you yet. Contact Admin / HR."
                          : "No active projects available."}
                      </div>
                    )}
                  </SelectContent>
                </Select>
                {errors.projectId && <p className="text-xs text-red-500">{errors.projectId}</p>}


                {/* ── Interview mode toggle — only shown when a project is selected ── */}
                {projectSelected && (
                  <div className="space-y-2 pt-1">
                    <Label className="font-bold text-sm">Interview Mode</Label>
                    <InterviewModeToggle value={interviewMode} onChange={setInterviewMode} />
                    <p className="text-xs text-muted-foreground">
                      {interviewMode === "ai"
                        ? "Candidates scoring ≥ 80% will receive an AI interview link automatically."
                        : "The interviewer will conduct the session using the questions defined in this project."}
                    </p>
                  </div>
                )}


                {/* ── Manual mode: show project questions ──────────────────── */}
                {projectSelected && interviewMode === "manual" && (
                  <ProjectQuestionsPreview questions={projectQuestions} />
                )}
              </div>


              <div className="md:col-span-2"><hr /></div>


              {/* Candidate Name */}
              <div className="space-y-2">
                <Label className="font-bold">Candidate Name</Label>
                <Input
                  value={formData.candidateName}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("candidateName", e.target.value)}
                  className={cn({ "border-red-500": errors.candidateName })}
                />
                {errors.candidateName && <p className="text-xs text-red-500">{errors.candidateName}</p>}
              </div>


              {/* Candidate Email */}
              <div className="space-y-2">
                <Label className="font-bold">Candidate Email</Label>
                <Input
                  type="email"
                  value={formData.candidateEmail}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("candidateEmail", e.target.value)}
                  className={cn({ "border-red-500": errors.candidateEmail })}
                />
                {errors.candidateEmail && <p className="text-xs text-red-500">{errors.candidateEmail}</p>}
              </div>


              {/* Phone */}
              <div className="space-y-2">
                <Label className="font-bold">Phone Number</Label>
                <Input
                  value={formData.phoneNumber}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("phoneNumber", e.target.value)}
                  maxLength={10}
                  className={cn({ "border-red-500": errors.phoneNumber })}
                />
                {errors.phoneNumber && <p className="text-xs text-red-500">{errors.phoneNumber}</p>}
              </div>


              {/* Current Location */}
              <div className="space-y-2">
                <Label className="font-bold">Current Location</Label>
                <Input
                  value={formData.currentLocation}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("currentLocation", e.target.value)}
                  className={cn({ "border-red-500": errors.currentLocation })}
                />
                {errors.currentLocation && <p className="text-xs text-red-500">{errors.currentLocation}</p>}
              </div>


              {/* Permanent Location */}
              <div className="space-y-2">
                <Label className="font-bold">Permanent Location</Label>
                <Input
                  value={formData.permanentLocation}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("permanentLocation", e.target.value)}
                  className={cn({ "border-red-500": errors.permanentLocation })}
                />
                {errors.permanentLocation && <p className="text-xs text-red-500">{errors.permanentLocation}</p>}
              </div>


              {/* Experience */}
              <div className="space-y-2">
                <Label className="font-bold">Experience (Years)</Label>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  value={formData.experience}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("experience", e.target.value)}
                  className={cn({ "border-red-500": errors.experience })}
                />
                {errors.experience && <p className="text-xs text-red-500">{errors.experience}</p>}
              </div>


              {/* Designation */}
              <div className="space-y-2">
                <Label className="font-bold">Candidate Designation</Label>
                <Input
                  value={formData.candidateDesignation}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("candidateDesignation", e.target.value)}
                  className={cn({ "border-red-500": errors.candidateDesignation })}
                />
                {errors.candidateDesignation && <p className="text-xs text-red-500">{errors.candidateDesignation}</p>}
              </div>


              {/* Current CTC */}
              <div className="space-y-2">
                <Label className="font-bold">Current CTC</Label>
                <Input
                  type="number"
                  min="0"
                  value={formData.currentCtc}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("currentCtc", e.target.value)}
                  className={cn({ "border-red-500": errors.currentCtc })}
                />
                {errors.currentCtc && <p className="text-xs text-red-500">{errors.currentCtc}</p>}
              </div>


              {/* Expected CTC */}
              <div className="space-y-2">
                <Label className="font-bold">Expected CTC</Label>
                <Input
                  type="number"
                  min="0"
                  value={formData.expectedCtc}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("expectedCtc", e.target.value)}
                  className={cn({ "border-red-500": errors.expectedCtc })}
                />
                {errors.expectedCtc && <p className="text-xs text-red-500">{errors.expectedCtc}</p>}
              </div>


              {/* Reporting Manager (required — receives every candidate update email) */}
              <div className="space-y-2">
                <Label className="font-bold">Reporting Manager Name</Label>
                <Input
                  value={formData.reportingManagerName}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("reportingManagerName", e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  className={cn({ "border-red-500": errors.reportingManagerName })}
                />
                {errors.reportingManagerName && <p className="text-xs text-red-500">{errors.reportingManagerName}</p>}
              </div>

              <div className="space-y-2">
                <Label className="font-bold">Reporting Manager Email</Label>
                <Input
                  type="email"
                  value={formData.reportingManagerEmail}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleInputChange("reportingManagerEmail", e.target.value)}
                  placeholder="manager@company.com"
                  className={cn({ "border-red-500": errors.reportingManagerEmail })}
                />
                {errors.reportingManagerEmail && <p className="text-xs text-red-500">{errors.reportingManagerEmail}</p>}
              </div>


              {shouldShowFields && (
                <>
                  <div className="space-y-2">
                    <Label className="font-bold">Project Role / Designation</Label>
                    <Input value={formData.role} disabled className="bg-muted/30 cursor-not-allowed" />
                  </div>
                  <div className="space-y-2">
                    <Label className="font-bold">Project Location</Label>
                    <Input value={formData.location} disabled className="bg-muted/30 cursor-not-allowed" />
                  </div>
                </>
              )}


              {/* Notice Period */}
              <div className="space-y-2">
                <Label className="font-bold">Notice Period</Label>
                <Select
                  value={formData.noticePeriod}
                  onValueChange={(v: string) => handleInputChange("noticePeriod", v)}
                >
                  <SelectTrigger className={cn({ "border-red-500": errors.noticePeriod })}>
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    {NOTICE_PERIOD_OPTIONS.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                  </SelectContent>
                </Select>
                {errors.noticePeriod && <p className="text-xs text-red-500">{errors.noticePeriod}</p>}
              </div>


              {/* Onsite comfort */}
              <div className="space-y-3">
                <Label className={cn("font-bold", { "text-red-500": errors.isComfortableOnsite })}>
                  Comfortable working onsite?
                </Label>
                <RadioGroup
                  value={formData.isComfortableOnsite}
                  onValueChange={(v: string) => handleInputChange("isComfortableOnsite", v)}
                  className="flex items-center gap-6 pt-2"
                >
                  <div className="flex items-center space-x-2"><RadioGroupItem value="Yes" id="yes" /><Label htmlFor="yes">Yes</Label></div>
                  <div className="flex items-center space-x-2"><RadioGroupItem value="No" id="no" /><Label htmlFor="no">No</Label></div>
                </RadioGroup>
                {errors.isComfortableOnsite && <p className="text-xs text-red-500">{errors.isComfortableOnsite}</p>}
              </div>


              {/* Comments */}
              <div className="md:col-span-2 space-y-2">
                <Label className="font-bold">Comments</Label>
                <Textarea
                  value={formData.comments}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => handleInputChange("comments", e.target.value)}
                />
              </div>
            </div>


            {/*
             * ── RE-EVAL EXTENSION: Cancel button added in re-evaluation mode ──
             * Submit button text/label changes; underlying handler is unchanged.
             */}
            {/*
             * ── RE-EVAL / EDIT-PROFILE EXTENSION: Cancel button + label changes ──
             * Underlying submit handler is unchanged; only what's rendered here differs.
             */}
            <div className={cn("flex gap-3", !isReEvaluation && !isEditProfile && "block")}>
              {(isReEvaluation || isEditProfile) && (
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => router.push(isEditProfile ? `/candidates/${editProfileCandidateId}` : "/candidates/rejected")}
                  disabled={isLoading || isLoadingExtracting}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                className={cn(
                  "h-12 text-lg",
                  (isReEvaluation || isEditProfile) ? "flex-1 bg-blue-600 hover:bg-blue-700 gap-2" : "w-full",
                )}
                disabled={isLoading || isLoadingExtracting}
              >
                {isLoading
                  ? <><Loader2 className="animate-spin mr-2 h-5 w-5" /> {isReEvaluation ? "Re-Submitting…" : isEditProfile ? "Saving…" : "Submitting & Scoring…"}</>
                  : isReEvaluation
                    ? <><RotateCcw className="h-5 w-5" /> Re-Submit to Active Pipeline</>
                    : isEditProfile
                      ? <>Save Professional Background</>
                      : "Submit Candidate"
                }
              </Button>
            </div>
            {/* ── END RE-EVAL EXTENSION ───────────────────────────────────────── */}


          </form>
        </CardContent>
      </Card>
    </div>
  );
}