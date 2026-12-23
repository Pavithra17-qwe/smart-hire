'use client';

import React, { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  ArrowLeft, User, Mail, Phone, Briefcase, CalendarDays, Hash, Copy, Check, FileText, ShieldCheck, Eye, Download,
  CheckCircle2, XCircle, Loader2, AlertTriangle, History, ChevronDown, ChevronRight, Send, ClipboardList, ExternalLink, Pencil, Info, Upload, Paperclip, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { DOCUMENT_REQUIREMENTS } from '@/lib/documentRequirements';
import { StatusBadge, SectionHeader, Modal, callApi } from '@/components/doc-verification/ui';
import {
  BGC_CATEGORIES, BGC_STATUSES, REUPLOAD_ALLOWED_STATUS, REVIEWABLE_DOC_STATUSES,
  bgcEntry, candidateJoiningDate, candidatePhone, computeBgcOverall, computeDocOverall, currentFiles, documentHistory,
  fileKind, fmtDate, fmtDateTime, rejectedAwaitingRequest, reviewOf,
  type BgcStatus, type CandidateFile, type HistoryFile,
} from '@/lib/docVerification';

type Tab = 'documents' | 'bgc';

// Background-check rows that get an "Upload" button for proof (e.g. a filled reference check form)
const canAttachBgc = (k: { key: string; label: string }) => /reference/i.test(k.key) || /reference/i.test(k.label);
const BGC_ACCEPT = '.pdf,.jpg,.jpeg,.png';
const BGC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const BGC_MAX_BYTES = 5 * 1024 * 1024;
type Flash = { kind: 'ok' | 'warn' | 'err'; text: string } | null;
type ActivityItem = { id: string; stage: string; action: string; status: string; feedback: string; by: string; at: number };

const DETAIL_SECTIONS: { title: string; key: string; fields: [string, string][] }[] = [
  { title: 'Personal Details', key: 'personal', fields: [['fullName', 'Full Name'], ['dob', 'Date of Birth'], ['phone', 'Phone'], ['email', 'Email'], ['gender', 'Gender'], ['nationality', 'Nationality']] },
  { title: 'Educational Details', key: 'education', fields: [['tenthBoard', '10th Board'], ['tenthYear', '10th Year'], ['tenthPct', '10th %'], ['twelfthBoard', '12th Board'], ['twelfthYear', '12th Year'], ['twelfthPct', '12th %'], ['gradUniv', 'University'], ['gradYear', 'Graduation Year'], ['gradPct', 'Graduation %']] },
  { title: 'Bank Details', key: 'bank', fields: [['holderName', 'Account Holder'], ['accountNumber', 'Account Number'], ['ifsc', 'IFSC'], ['bankName', 'Bank'], ['branchName', 'Branch']] },
  { title: 'Address Details', key: 'address', fields: [['currentAddress', 'Current Address'], ['permanentAddress', 'Permanent Address'], ['city', 'City'], ['state', 'State'], ['pin', 'PIN']] },
];

export default function CandidateDocumentDetailsPage({ params }: { params: Promise<{ candidateId: string }> }) {
  const { candidateId } = use(params);
  const { user, role, loading: authLoading } = useAuth();
  const allowed = role === 'hr' || role === 'admin';

  const [c, setC] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [tab, setTab] = useState<Tab>('documents');
  const [flash, setFlash] = useState<Flash>(null);
  const [busy, setBusy] = useState('');                       // key of the action in flight

  const [preview, setPreview] = useState<{ file: CandidateFile | HistoryFile; url: string; loading: boolean; err: string } | null>(null);
  const [rejecting, setRejecting] = useState<CandidateFile | null>(null);
  const [bgcEditing, setBgcEditing] = useState<string | null>(null);

  /* ── live data ── */
  useEffect(() => {
    if (!allowed || !candidateId) return;
    const unsub = onSnapshot(doc(db, 'candidates', candidateId), snap => {
      setC(snap.exists() ? { id: snap.id, ...snap.data() } : null);
      setLoading(false);
    }, err => { console.error('[DocDetails] snapshot', err); setLoading(false); });
    return () => unsub();
  }, [candidateId, allowed]);

  useEffect(() => {
    if (!allowed || !candidateId) return;
    const q = query(collection(db, 'candidate_history'), where('candidateId', '==', candidateId));
    const unsub = onSnapshot(q, snap => {
      const items: ActivityItem[] = snap.docs
        .map(d => {
          const h: any = d.data();
          return {
            id: d.id, stage: h.stage || '', action: h.action || '', status: h.status || '', feedback: h.feedback || '',
            by: h.updatedByName || '—', at: h.updatedAt?.toMillis?.() ?? 0,
          };
        })
        .filter(h => ['Document Verification', 'Background Check', 'Document Stage'].includes(h.stage))
        .sort((a, b) => b.at - a.at);
      setActivity(items);
    }, err => console.error('[DocDetails] history', err));
    return () => unsub();
  }, [candidateId, allowed]);

  // Release blob URLs created for the resume preview
  useEffect(() => () => { if (preview?.url.startsWith('blob:')) URL.revokeObjectURL(preview.url); }, [preview?.url]);

  const docOverall = useMemo(() => (c ? computeDocOverall(c) : null), [c]);
  const bgcOverall = useMemo(() => (c ? computeBgcOverall(c) : null), [c]);
  const { files, awaitingReupload } = useMemo(() => (c ? currentFiles(c) : { files: [], awaitingReupload: false }), [c]);
  const history = useMemo(() => (c ? documentHistory(c) : []), [c]);
  const pendingRequests = useMemo(() => (c ? rejectedAwaitingRequest(c) : []), [c]);

  // Required documents the candidate has not uploaded
  const missing = useMemo(() => {
    if (!c) return [];
    const have = new Set(files.map(f => f.key));
    return DOCUMENT_REQUIREMENTS.filter(r => r.required && !have.has(r.key));
  }, [c, files]);

  /* ── guards ── */
  if (authLoading || (allowed && loading)) return <Centered><Loader2 className="h-7 w-7 animate-spin text-primary" /><span className="text-sm text-muted-foreground">Loading candidate…</span></Centered>;
  if (!allowed) return <Centered><ShieldCheck className="h-10 w-10 text-muted-foreground/40" /><span className="font-semibold">You don&apos;t have access to this module.</span></Centered>;
  if (!c) return <Centered><span className="font-semibold">Candidate not found.</span><Link href="/document-verification" className="text-sm text-primary hover:underline">Back to dashboard</Link></Centered>;

  const docStatus: string = c.documentStatus || 'Locked';
  const canReview = (f: CandidateFile) =>
    f.source === 'resume' ? !['Rejected', 'Locked'].includes(docStatus) : REVIEWABLE_DOC_STATUSES.includes(docStatus) && !awaitingReupload;
  const canRequestReupload = docStatus === REUPLOAD_ALLOWED_STATUS;

  /* ── actions ── */
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setFlash(null);
    try { await fn(); }
    catch (e: any) { setFlash({ kind: 'err', text: e.message || 'Something went wrong.' }); }
    finally { setBusy(''); }
  };

  const approve = (f: CandidateFile) => run(`approve:${f.key}`, async () => {
    await callApi(user, '/api/doc-verification/action', { candidateId, action: 'approve-doc', docKey: f.key, path: f.path });
    setFlash({ kind: 'ok', text: `${f.type} approved.` });
  });

  const reject = (f: CandidateFile, reason: string, requestReupload: boolean) => run(`reject:${f.key}`, async () => {
    const res = await callApi<{ reupload: { sentTo: string; count: number } | null; warning?: string }>(user, '/api/doc-verification/action', {
      candidateId, action: 'reject-doc', docKey: f.key, path: f.path, reason, requestReupload,
    });
    setRejecting(null);
    if (res.warning) setFlash({ kind: 'warn', text: res.warning });
    else if (res.reupload) setFlash({ kind: 'ok', text: `${f.type} rejected. Re-upload request emailed to ${res.reupload.sentTo || 'the candidate'}.` });
    else setFlash({ kind: 'ok', text: `${f.type} rejected.${f.source === 'upload' && canRequestReupload ? ' Use “Request Re-upload” when you have finished reviewing.' : ''}` });
  });

  const requestReupload = () => run('reupload', async () => {
    const res = await callApi<{ reupload: { sentTo: string; count: number } }>(user, '/api/doc-verification/action', { candidateId, action: 'request-reupload' });
    setFlash({ kind: 'ok', text: `Re-upload request for ${res.reupload.count} document(s) emailed to ${res.reupload.sentTo || 'the candidate'}.` });
  });

  const saveBgc = (category: string, status: BgcStatus, remarks: string, verificationDate: string) => run(`bgc:${category}`, async () => {
    await callApi(user, '/api/doc-verification/action', { candidateId, action: 'bgc-update', category, status, remarks, verificationDate });
    setBgcEditing(null);
    setFlash({ kind: 'ok', text: `${BGC_CATEGORIES.find(k => k.key === category)?.label} updated to ${status}.` });
  });

  // Upload proof for a background-check item: get a signed URL, PUT the file, then record it
  const uploadBgcFile = (category: string, label: string, file?: File | null) => {
    if (!file) return;
    if (!BGC_TYPES.includes(file.type)) { setFlash({ kind: 'err', text: 'Only PDF, JPG or PNG files can be uploaded.' }); return; }
    if (file.size > BGC_MAX_BYTES) { setFlash({ kind: 'err', text: 'File must be 5 MB or smaller.' }); return; }
    return run(`bgcup:${category}`, async () => {
      const start = await callApi<{ uploadUrl: string; path: string; requiredHeaders?: Record<string, string> }>(
        user, '/api/doc-verification/bgc-attachment',
        { action: 'start', candidateId, category, fileName: file.name, contentType: file.type, size: file.size },
      );
      const put = await fetch(start.uploadUrl, { method: 'PUT', headers: start.requiredHeaders || { 'Content-Type': file.type }, body: file })
        .catch(() => null);
      if (!put || !put.ok) throw new Error('The upload was blocked by storage. Please try again.');
      await callApi(user, '/api/doc-verification/bgc-attachment', { action: 'complete', candidateId, category, path: start.path, fileName: file.name });
      setFlash({ kind: 'ok', text: `${file.name} uploaded for ${label}.` });
    });
  };

  const removeBgcFile = (category: string, label: string, a: { path: string; name: string }) => {
    if (!window.confirm(`Remove ${a.name} from ${label}?`)) return;
    return run(`bgcrm:${a.path}`, async () => {
      await callApi(user, '/api/doc-verification/bgc-attachment', { action: 'remove', candidateId, category, path: a.path });
      setFlash({ kind: 'ok', text: `${a.name} removed from ${label}.` });
    });
  };

  /* ── file access ── */
  const resumeBlobUrl = () => {
    const bytes = atob(c.resumeFile.data);
    const arr = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
    return URL.createObjectURL(new Blob([arr], { type: c.resumeFile.type || 'application/pdf' }));
  };

  const signedUrl = async (f: CandidateFile | HistoryFile, mode: 'inline' | 'attachment') => {
    // Background-check uploads are served by their own route (they aren't in the candidate's documents list)
    const bgcCategory = (f as any).bgcCategory as string | undefined;
    const res = bgcCategory
      ? await callApi<{ url: string }>(user, '/api/doc-verification/bgc-attachment', { action: 'view', candidateId, category: bgcCategory, path: f.path, mode })
      : await callApi<{ url: string }>(user, '/api/doc-verification/file', { candidateId, path: f.path, mode });
    return res.url;
  };

  const openPreview = async (f: CandidateFile | HistoryFile) => {
    if (f.source === 'resume') { setPreview({ file: f, url: resumeBlobUrl(), loading: false, err: '' }); return; }
    setPreview({ file: f, url: '', loading: true, err: '' });
    try { const url = await signedUrl(f, 'inline'); setPreview(p => (p && p.file.path === f.path ? { ...p, url, loading: false } : p)); }
    catch (e: any) { setPreview(p => (p && p.file.path === f.path ? { ...p, loading: false, err: e.message || 'Could not load the document.' } : p)); }
  };

  const download = (f: CandidateFile | HistoryFile) => run(`dl:${f.path}`, async () => {
    const url = f.source === 'resume' ? resumeBlobUrl() : await signedUrl(f, 'attachment');
    const a = document.createElement('a');
    a.href = url; a.download = f.name || 'document'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  const bgcDone = BGC_CATEGORIES.filter(k => ['Verified', 'Failed'].includes(bgcEntry(c, k.key).status)).length;
  const joining = candidateJoiningDate(c);

  return (
    <div className="w-full space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline" className="gap-2 font-semibold">
          <Link href="/document-verification"><ArrowLeft className="h-4 w-4" /> Back to Dashboard</Link>
        </Button>
        <Button asChild variant="ghost" className="gap-2 text-sm">
          <Link href={`/candidates/${candidateId}`}>Open Candidate Workflow <ExternalLink className="h-3.5 w-3.5" /></Link>
        </Button>
      </div>

      {/* ── Candidate profile summary ── */}
      <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-4 border-b border-sky-100 bg-sky-50 px-5 py-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary">
            {(c.candidateName || '?').charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold text-sky-950">{c.candidateName || '—'}</h2>
            <p className="text-sm text-sky-800/80">{c.candidateDesignation || '—'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Documents</p>
              <StatusBadge status={docOverall!.label === 'Re-upload Required' ? docOverall!.label : docOverall!.status} />
            </div>
            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Background Check</p>
              <StatusBadge status={bgcOverall!.status} />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem icon={User} label="Candidate Name" value={c.candidateName} />
          <InfoItem icon={Hash} label="Candidate ID" value={candidateId} mono copy />
          <InfoItem icon={Mail} label="Email" value={c.candidateEmail} />
          <InfoItem icon={Phone} label="Phone Number" value={candidatePhone(c)} />
          <InfoItem icon={Briefcase} label="Position" value={c.candidateDesignation} />
          {joining && <InfoItem icon={CalendarDays} label="Joining Date" value={fmtDate(joining)} />}
        </div>
      </div>

      {flash && (
        <div className={cn('flex items-start gap-2 rounded-lg border px-4 py-3 text-sm',
          flash.kind === 'ok' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
          flash.kind === 'warn' && 'border-amber-200 bg-amber-50 text-amber-900',
          flash.kind === 'err' && 'border-rose-200 bg-rose-50 text-rose-800')}>
          {flash.kind === 'ok' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
          <span className="flex-1">{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-semibold opacity-70 hover:opacity-100">Dismiss</button>
        </div>
      )}

      {/* ── Tabs ── */}
      <div className="flex gap-1 rounded-xl border bg-white p-1 shadow-sm" role="tablist">
        {([['documents', 'Document Verification', FileText, `${files.filter(f => f.source === 'upload').length} files`], ['bgc', 'Background Check', ShieldCheck, `${bgcDone}/${BGC_CATEGORIES.length} done`]] as const).map(([key, label, Icon, meta]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={cn('flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors',
              tab === key ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-sky-50 hover:text-foreground')}>
            <Icon className="h-4 w-4" /> {label}
            <span className={cn('rounded-full px-2 py-0.5 text-[10px]', tab === key ? 'bg-white/20' : 'bg-slate-100')}>{meta}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-5">
          {tab === 'documents' ? (
            <>
              {/* Status banners */}
              {docStatus === 'Pending' && !awaitingReupload && (
                <Banner tone="info" icon={Info} title="Waiting for the candidate to submit documents">
                  Secure upload link sent {fmtDateTime(c.documentUploadSentAt)} · expires {fmtDateTime(c.documentUploadExpiresAt)}.
                </Banner>
              )}
              {awaitingReupload && (
                <Banner tone="warn" icon={Send} title="Re-upload requested — waiting for the candidate">
                  <p>Link sent {fmtDateTime(c.documentUploadSentAt)} · expires {fmtDateTime(c.documentUploadExpiresAt)}. Documents below are the ones already on record.</p>
                  {c.documentReuploadReason && <p className="mt-1.5 whitespace-pre-line text-xs">{c.documentReuploadReason}</p>}
                </Banner>
              )}
              {pendingRequests.length > 0 && (
                <Banner tone="err" icon={XCircle} title={`${pendingRequests.length} rejected document${pendingRequests.length > 1 ? 's' : ''} not yet sent back to the candidate`}
                  action={canRequestReupload ? (
                    <Button size="sm" onClick={requestReupload} disabled={busy === 'reupload'} className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700">
                      {busy === 'reupload' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Request Re-upload
                    </Button>
                  ) : undefined}>
                  {pendingRequests.map(f => f.type).join(', ')}.{' '}
                  {canRequestReupload
                    ? 'The candidate will be emailed a new secure link and will only need to replace these documents.'
                    : `A re-upload can only be requested while documents are awaiting review (current status: ${docStatus}).`}
                </Banner>
              )}
              {docOverall!.status === 'Verified' && docStatus === 'Uploaded' && (
                <Banner tone="ok" icon={CheckCircle2} title="All mandatory documents are approved"
                  action={<Button asChild size="sm" variant="outline"><Link href={`/candidates/${candidateId}`}>Open Candidate Workflow</Link></Button>}>
                  To continue to the offer, use “Verify &amp; Move to Offer” on the candidate workflow page. That keeps the existing offer approval process unchanged.
                </Banner>
              )}
              {docStatus === 'Verified' && (
                <Banner tone="ok" icon={CheckCircle2} title="Documents verified in the candidate workflow">
                  This candidate has moved on to the offer stage.
                </Banner>
              )}
              {docStatus === 'On Hold' && (
                <Banner tone="warn" icon={Info} title="Document stage is on hold">
                  {c.documentHoldFeedback ? `“${c.documentHoldFeedback}”. ` : ''}Resume it from the candidate workflow before requesting a re-upload.
                </Banner>
              )}

              {/* Documents */}
              <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
                <SectionHeader icon={FileText} title="Uploaded Documents"
                  right={c.documentSubmittedAt ? <span className="text-[11px] text-sky-800/70">Submitted {fmtDateTime(c.documentSubmittedAt)}</span> : undefined} />
                {!files.length && !missing.length ? (
                  <p className="px-5 py-10 text-center text-sm text-muted-foreground">No documents uploaded yet.</p>
                ) : (
                  <div className="divide-y">
                    {files.map(f => (
                      <DocRow key={f.path} c={c} file={f} history={history.filter(h => h.key === f.key)}
                        canReview={canReview(f)} busy={busy}
                        onView={openPreview} onDownload={download} onApprove={approve} onReject={setRejecting} />
                    ))}
                    {missing.map(m => (
                      <div key={m.key} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-400"><FileText className="h-4 w-4" /></div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold">{m.label}</p>
                          <p className="text-xs text-muted-foreground">Not uploaded</p>
                        </div>
                        <StatusBadge status={awaitingReupload ? 'Re-upload Requested' : 'Pending'} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Candidate-submitted details (incl. bank details) */}
              {c.candidateDocDetails && <SubmittedDetails details={c.candidateDocDetails} />}
            </>
          ) : (
            <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
              <SectionHeader icon={ShieldCheck} title="Background Verification"
                right={<div className="flex items-center gap-2"><span className="text-[11px] text-sky-800/70">{bgcDone}/{BGC_CATEGORIES.length} closed</span><StatusBadge status={bgcOverall!.status} /></div>} />
              <div className="h-1.5 bg-slate-100">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${(bgcDone / BGC_CATEGORIES.length) * 100}%` }} />
              </div>
              {bgcOverall!.failed > 0 && (
                <p className="flex items-center gap-2 border-b bg-rose-50 px-5 py-2.5 text-xs font-semibold text-rose-700">
                  <AlertTriangle className="h-3.5 w-3.5" /> {bgcOverall!.failed} verification{bgcOverall!.failed > 1 ? 's' : ''} failed — review the remarks below.
                </p>
              )}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Verification</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Verified By</th>
                      <th className="px-4 py-3 font-semibold">Verification Date</th>
                      <th className="px-4 py-3 font-semibold">Remarks</th>
                      <th className="px-5 py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {BGC_CATEGORIES.map(k => {
                      const e = bgcEntry(c, k.key);
                      const touched = e.status !== 'Not Started' || !!e.updatedAt;
                      return (
                        <tr key={k.key} className="align-top">
                          <td className="px-5 py-3.5">
                            <p className="font-semibold">{k.label}</p>
                            <p className="text-xs text-muted-foreground">{k.hint}</p>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusBadge status={e.status} />
                              {canAttachBgc(k) && (
                                <>
                                  <input id={`bgc-file-${k.key}`} type="file" accept={BGC_ACCEPT} className="hidden"
                                    onChange={ev => { uploadBgcFile(k.key, k.label, ev.target.files?.[0]); ev.target.value = ''; }} />
                                  <Button asChild size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]">
                                    <label htmlFor={`bgc-file-${k.key}`} className={cn('cursor-pointer', busy === `bgcup:${k.key}` && 'pointer-events-none opacity-60')}>
                                      {busy === `bgcup:${k.key}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                                      {busy === `bgcup:${k.key}` ? 'Uploading…' : 'Upload'}
                                    </label>
                                  </Button>
                                </>
                              )}
                            </div>
                            {canAttachBgc(k) && Array.isArray(c.bgcAttachments?.[k.key]) && c.bgcAttachments[k.key].length > 0 && (
                              <ul className="mt-2 space-y-1">
                                {(c.bgcAttachments[k.key] as any[]).map((a, i) => (
                                  <li key={`${a.path}-${i}`} className="flex items-center gap-1.5 text-[11px]">
                                    <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                                    <button type="button" title={a.name}
                                      onClick={() => openPreview({ key: `bgc_${k.key}`, type: `${k.label} file`, name: a.name, path: a.path, size: a.size, contentType: a.contentType, uploadedAt: a.uploadedAt, source: 'upload', bgcCategory: k.key } as any)}
                                      className="max-w-[160px] truncate font-semibold text-sky-700 hover:underline">
                                      {a.name}
                                    </button>
                                    <span className="text-muted-foreground">· {fmtDate(a.uploadedAt)}</span>
                                    <button type="button" title="Remove file" aria-label={`Remove ${a.name}`}
                                      onClick={() => removeBgcFile(k.key, k.label, a)}
                                      disabled={busy === `bgcrm:${a.path}`}
                                      className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50">
                                      {busy === `bgcrm:${a.path}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3" />}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="px-4 py-3.5">{touched ? e.verifiedByName || '—' : '—'}</td>
                          <td className="px-4 py-3.5">{e.verificationDate ? fmtDate(e.verificationDate) : '—'}</td>
                          <td className="max-w-[260px] px-4 py-3.5">
                            <p className="whitespace-pre-line break-words text-xs text-slate-700">{e.remarks || '—'}</p>
                            {e.updatedAt && <p className="mt-1 text-[10px] text-muted-foreground">Updated {fmtDateTime(e.updatedAt)}</p>}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <Button size="sm" variant="outline" onClick={() => setBgcEditing(k.key)} className="h-8 gap-1.5 text-xs">
                              <Pencil className="h-3.5 w-3.5" /> Update Status
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="border-t px-5 py-3 text-[11px] text-muted-foreground">
                Background check status is tracked separately from document verification and does not change the candidate workflow.
              </p>
            </div>
          )}
        </div>

        {/* ── Activity log ── */}
        <div className="h-fit overflow-hidden rounded-xl border bg-white shadow-sm">
          <SectionHeader icon={History} title="Verification Activity" />
          {activity.length ? (
            <ol className="max-h-[640px] divide-y overflow-auto">
              {activity.map(a => (
                <li key={a.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-sky-800">{a.stage === 'Document Stage' ? 'Candidate Workflow' : a.stage}</span>
                    <StatusBadge status={a.status || a.action} className="text-[10px]" />
                  </div>
                  {a.feedback && <p className="mt-1 line-clamp-3 whitespace-pre-line text-xs text-slate-700">{a.feedback}</p>}
                  <p className="mt-1 text-[10px] text-muted-foreground">{a.by} · {a.at ? fmtDateTime(a.at) : '—'}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">No verification activity yet.</p>
          )}
        </div>
      </div>

      {/* ── Modals ── */}
      <Modal open={!!preview} wide title={preview ? `${preview.file.type} — ${preview.file.name}` : ''} onClose={() => setPreview(null)}
        footer={preview && (
          <>
            <Button variant="outline" onClick={() => download(preview.file)} disabled={busy === `dl:${preview.file.path}`} className="gap-1.5">
              <Download className="h-4 w-4" /> Download
            </Button>
            <Button onClick={() => setPreview(null)}>Close</Button>
          </>
        )}>
        {preview && <PreviewBody preview={preview} />}
      </Modal>

      <RejectModal file={rejecting} allowReupload={!!rejecting && rejecting.source === 'upload' && canRequestReupload}
        busy={!!rejecting && busy === `reject:${rejecting.key}`} onClose={() => setRejecting(null)} onSubmit={reject} />

      <BgcModal categoryKey={bgcEditing} entry={bgcEditing ? bgcEntry(c, bgcEditing) : null}
        busy={!!bgcEditing && busy === `bgc:${bgcEditing}`} onClose={() => setBgcEditing(null)} onSubmit={saveBgc} />
    </div>
  );
}

/* ───────────────────────── pieces ───────────────────────── */

function DocRow({ c, file, history, canReview, busy, onView, onDownload, onApprove, onReject }: {
  c: any; file: CandidateFile; history: HistoryFile[]; canReview: boolean; busy: string;
  onView: (f: CandidateFile | HistoryFile) => void; onDownload: (f: CandidateFile | HistoryFile) => void;
  onApprove: (f: CandidateFile) => void; onReject: (f: CandidateFile) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const { state, review } = reviewOf(c, file.key, file.path);
  const label = state === 'Rejected' ? (review?.reuploadRequested ? 'Re-upload Requested' : 'Re-upload Required') : state;
  const isImage = fileKind(file.contentType, file.name) !== 'PDF';

  return (
    <div className="px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', isImage ? 'bg-violet-50 text-violet-600' : 'bg-rose-50 text-rose-600')}>
          <FileText className="h-4 w-4" />
        </div>
        <div className="min-w-[180px] flex-1">
          <p className="text-sm font-semibold">{file.type}{file.source === 'resume' && <span className="ml-1.5 text-[10px] font-medium text-muted-foreground">(from application)</span>}</p>
          <p className="truncate text-xs text-muted-foreground" title={file.name}>
            {file.name} · {fileKind(file.contentType, file.name)}{file.size ? ` · ${fmtSize(file.size)}` : ''} · Uploaded {fmtDate(file.uploadedAt)}
          </p>
        </div>
        <div className="flex w-full flex-col items-start gap-0.5 sm:w-auto sm:items-end">
          <StatusBadge status={label} />
          {review && <p className="text-[10px] text-muted-foreground">{review.byName} · {fmtDateTime(review.at)}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => onView(file)}><Eye className="h-3.5 w-3.5" /> View</Button>
          <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => onDownload(file)} disabled={busy === `dl:${file.path}`}>
            {busy === `dl:${file.path}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Download
          </Button>
          {canReview && (
            <>
              <Button size="sm" className="h-8 gap-1 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                onClick={() => onApprove(file)} disabled={state === 'Verified' || busy === `approve:${file.key}`}>
                {busy === `approve:${file.key}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Approve
              </Button>
              <Button size="sm" variant="outline" className="h-8 gap-1 border-rose-200 text-xs text-rose-700 hover:bg-rose-50"
                onClick={() => onReject(file)} disabled={state === 'Rejected'}>
                <XCircle className="h-3.5 w-3.5" /> Reject / Re-upload
              </Button>
            </>
          )}
        </div>
      </div>

      {state === 'Rejected' && review?.reason && (
        <p className="ml-12 mt-2 rounded-md border border-rose-100 bg-rose-50 px-3 py-1.5 text-xs text-rose-800"><strong>Reason:</strong> {review.reason}</p>
      )}

      {history.length > 0 && (
        <div className="ml-12 mt-2">
          <button type="button" onClick={() => setShowHistory(s => !s)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:underline">
            {showHistory ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />} Previous uploads ({history.length})
          </button>
          {showHistory && (
            <ul className="mt-2 space-y-1.5">
              {[...history].sort((a, b) => (b.archivedAt?.seconds ?? 0) - (a.archivedAt?.seconds ?? 0)).map(h => (
                <li key={h.path} className="flex flex-wrap items-center gap-2 rounded-md border bg-slate-50 px-3 py-2 text-xs">
                  <span className="min-w-0 flex-1 truncate" title={h.name}>
                    <strong>{h.name}</strong> · uploaded {fmtDate(h.uploadedAt)} · rejected by {h.reviewedByName || '—'} on {fmtDate(h.reviewedAt)}
                    {h.reason && <span className="text-rose-700"> — {h.reason}</span>}
                  </span>
                  <button type="button" onClick={() => onView({ ...h, source: 'upload' })} className="font-semibold text-sky-700 hover:underline">View</button>
                  <button type="button" onClick={() => onDownload({ ...h, source: 'upload' })} className="font-semibold text-sky-700 hover:underline">Download</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function PreviewBody({ preview }: { preview: { file: CandidateFile | HistoryFile; url: string; loading: boolean; err: string } }) {
  if (preview.loading) return <div className="flex h-[60vh] items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Loading document…</div>;
  if (preview.err) return <div className="flex h-[40vh] items-center justify-center px-6 text-center text-sm text-rose-600">{preview.err}</div>;
  const kind = fileKind(preview.file.contentType, preview.file.name);
  if (kind === 'PDF') return <iframe src={preview.url} title={preview.file.name} className="h-[75vh] w-full border-0 bg-slate-100" />;
  if (kind === 'PNG' || kind === 'JPG') {
    return (
      <div className="flex min-h-[50vh] items-center justify-center bg-slate-100 p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview.url} alt={preview.file.name} className="max-h-[72vh] max-w-full rounded-md object-contain shadow" />
      </div>
    );
  }
  return <div className="flex h-[40vh] items-center justify-center px-6 text-center text-sm text-muted-foreground">Preview isn&apos;t available for this file type. Use Download to open it.</div>;
}

function RejectModal({ file, allowReupload, busy, onClose, onSubmit }: {
  file: CandidateFile | null; allowReupload: boolean; busy: boolean;
  onClose: () => void; onSubmit: (f: CandidateFile, reason: string, requestReupload: boolean) => void;
}) {
  const [reason, setReason] = useState('');
  const [sendNow, setSendNow] = useState(true);
  const [err, setErr] = useState('');
  useEffect(() => { if (file) { setReason(''); setSendNow(true); setErr(''); } }, [file]);

  const submit = () => {
    if (!file) return;
    if (!reason.trim()) { setErr('Please enter a rejection reason. The candidate will see it.'); return; }
    onSubmit(file, reason.trim(), allowReupload && sendNow);
  };

  return (
    <Modal open={!!file} title={`Reject ${file?.type || 'document'}`} onClose={() => !busy && onClose()}
      footer={<>
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} disabled={busy} className="gap-1.5 bg-rose-600 text-white hover:bg-rose-700">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
          {allowReupload && sendNow ? 'Reject & Request Re-upload' : 'Reject Document'}
        </Button>
      </>}>
      <div className="space-y-4 p-5">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">Rejection reason <span className="text-rose-600">*</span></label>
          <Textarea value={reason} onChange={e => { setReason(e.target.value); setErr(''); }} maxLength={1000}
            placeholder="e.g. The marksheet is blurred and the roll number is not readable. Please upload a clear scan." className="min-h-[110px]" />
          {err && <p className="mt-1 text-xs text-rose-600">{err}</p>}
        </div>
        {allowReupload ? (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-sky-50/60 p-3 text-sm">
            <input type="checkbox" checked={sendNow} onChange={e => setSendNow(e.target.checked)} className="mt-0.5 h-4 w-4" />
            <span>
              <span className="font-semibold">Email the candidate a re-upload link now</span>
              <span className="block text-xs text-muted-foreground">Includes the reason and instructions. Uncheck if you are rejecting more documents first — you can then send one request for all of them.</span>
            </span>
          </label>
        ) : file?.source === 'resume' ? (
          <p className="text-xs text-muted-foreground">The resume comes from the application, so it can&apos;t be re-requested through the document upload link.</p>
        ) : (
          <p className="text-xs text-muted-foreground">A re-upload link can only be sent while documents are awaiting review. The rejection will still be recorded.</p>
        )}
      </div>
    </Modal>
  );
}

function BgcModal({ categoryKey, entry, busy, onClose, onSubmit }: {
  categoryKey: string | null; entry: ReturnType<typeof bgcEntry> | null; busy: boolean;
  onClose: () => void; onSubmit: (category: string, status: BgcStatus, remarks: string, date: string) => void;
}) {
  const today = new Date().toISOString().split('T')[0];
  const [status, setStatus] = useState<BgcStatus>('Not Started');
  const [remarks, setRemarks] = useState('');
  const [date, setDate] = useState(today);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (categoryKey && entry) {
      setStatus(entry.status); setRemarks(entry.remarks || ''); setDate(entry.verificationDate || today); setErr('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryKey]);

  const label = BGC_CATEGORIES.find(k => k.key === categoryKey)?.label || '';
  const submit = () => {
    if (!categoryKey) return;
    if ((status === 'Failed' || status === 'On Hold') && !remarks.trim()) { setErr(`Remarks are required when the status is "${status}".`); return; }
    if (status !== 'Not Started' && (!date || date > today)) { setErr('Choose a verification date that is today or earlier.'); return; }
    onSubmit(categoryKey, status, remarks.trim(), status === 'Not Started' ? '' : date);
  };

  return (
    <Modal open={!!categoryKey} title={`Update ${label}`} onClose={() => !busy && onClose()}
      footer={<>
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} disabled={busy} className="gap-1.5">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardList className="h-4 w-4" />} Save Status
        </Button>
      </>}>
      <div className="space-y-4 p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="relative">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">Verification status</label>
            <select value={status} onChange={e => { setStatus(e.target.value as BgcStatus); setErr(''); }}
              className="h-10 w-full rounded-lg border bg-white px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30">
              {BGC_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">Verification date</label>
            {/* Own positioned box so the calendar button can't spread over the status dropdown */}
            <div className="relative overflow-hidden rounded-lg">
              <input type="date" value={date} max={today} disabled={status === 'Not Started'} onChange={e => { setDate(e.target.value); setErr(''); }}
                onClick={e => { if (status !== 'Not Started') e.currentTarget.showPicker?.(); }}
                className="relative h-10 w-full rounded-lg border bg-white px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30 disabled:bg-slate-100" />
            </div>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">
            Remarks {(status === 'Failed' || status === 'On Hold') && <span className="text-rose-600">*</span>}
          </label>
          <Textarea value={remarks} onChange={e => { setRemarks(e.target.value); setErr(''); }} maxLength={2000}
            placeholder="Who was contacted, what was checked, any discrepancies…" className="min-h-[110px]" />
        </div>
        {err && <p className="text-xs text-rose-600">{err}</p>}
        <p className="text-[11px] text-muted-foreground">Your name and the time of this update are saved with the status.</p>
      </div>
    </Modal>
  );
}

function SubmittedDetails({ details }: { details: any }) {
  const [open, setOpen] = useState(false);
  const [showAcc, setShowAcc] = useState(false);
  const references: { name: string; phone: string }[] = Array.isArray(details?.references)
    ? details.references.map((r: any) => ({ name: String(r?.name ?? '').trim(), phone: String(r?.phone ?? '').trim() }))
    : [];
  return (
    <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full text-left">
        <SectionHeader icon={User} title="Candidate-Submitted Details (Personal, Education, Bank, Address, References)"
          right={open ? <ChevronDown className="h-4 w-4 text-sky-700" /> : <ChevronRight className="h-4 w-4 text-sky-700" />} />
      </button>
      {open && (
        <div className="space-y-5 p-5">
          {DETAIL_SECTIONS.map(sec => (
            <div key={sec.key}>
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-600">{sec.title}</p>
              <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                {sec.fields.map(([k, label]) => {
                  let v = String(details?.[sec.key]?.[k] ?? '').trim();
                  const isAcc = sec.key === 'bank' && k === 'accountNumber' && v;
                  if (isAcc && !showAcc) v = `••••${v.slice(-4)}`;
                  return (
                    <div key={k}>
                      <p className="text-[11px] text-muted-foreground">{label}</p>
                      <p className="break-words text-sm">
                        {v || '—'}
                        {isAcc && <button type="button" onClick={() => setShowAcc(s => !s)} className="ml-2 text-[11px] font-semibold text-sky-700 hover:underline">{showAcc ? 'Hide' : 'Show'}</button>}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* References added by the candidate on the document form */}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-600">
              References{references.length ? ` (${references.length})` : ''}
            </p>
            {references.length ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {references.map((r, i) => (
                  <div key={`${r.phone}-${i}`} className="rounded-lg border bg-slate-50 px-3 py-2.5">
                    <p className="text-[11px] text-muted-foreground">Reference {i + 1}</p>
                    <p className="break-words text-sm font-semibold">{r.name || '—'}</p>
                    {r.phone ? (
                      <a href={`tel:${r.phone}`} className="mt-0.5 inline-flex items-center gap-1 text-sm text-sky-700 hover:underline">
                        <Phone className="h-3.5 w-3.5" /> {r.phone}
                      </a>
                    ) : <p className="text-sm text-muted-foreground">—</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No references added.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function InfoItem({ icon: Icon, label, value, mono, copy }: { icon: any; label: string; value?: string; mono?: boolean; copy?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700"><Icon className="h-4 w-4" /></div>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
        <p className={cn('flex items-center gap-1.5 break-all text-sm', mono && 'font-mono text-xs')}>
          {value || '—'}
          {copy && value && (
            <button type="button" aria-label={`Copy ${label}`} onClick={() => { navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
              className="text-muted-foreground hover:text-foreground">
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          )}
        </p>
      </div>
    </div>
  );
}

function Banner({ tone, icon: Icon, title, children, action }: {
  tone: 'info' | 'warn' | 'err' | 'ok'; icon: any; title: string; children?: React.ReactNode; action?: React.ReactNode;
}) {
  const styles = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    err: 'border-rose-200 bg-rose-50 text-rose-900',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  }[tone];
  return (
    <div className={cn('flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3', styles)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-xs opacity-90">{children}</div>}
      </div>
      {action}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-center">{children}</div>;
}

const fmtSize = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);