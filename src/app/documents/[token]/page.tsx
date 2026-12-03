'use client';

import React, { use, useEffect, useState } from 'react';
import { Calendar } from 'lucide-react';
import { DOCUMENT_REQUIREMENTS, MAX_DOC_BYTES, ALLOWED_DOC_TYPES } from '@/lib/documentRequirements';
import { validateEducationYears } from '@/lib/educationValidation';

type Uploaded = { path: string; name: string; size: number; contentType: string };
type Errs = Record<string, string>;

const STEPS = ['Personal Details', 'Educational Details', 'Bank Account Details', 'Document Upload', 'Address Details', 'Review & Submit'];
const YEARS = Array.from({ length: 31 }, (_, i) => String(new Date().getFullYear() - i));
const ICON_COLORS = ['#EF4444', '#16A34A', '#7C3AED', '#2563EB', '#F97316'];

const C = { navy: '#0B3F7A', blue: '#0B5CD5', border: '#E2E8F0', muted: '#64748B', bg: '#F1F5F9' };

// ── Font scale (change these to resize the whole page) ──
const FS = { body: 17, label: 16, small: 14, title: 22, h1: 32, sub: 17, button: 17, stepper: 17 };

const inp: React.CSSProperties = { width: '100%', padding: '13px 15px', border: `1px solid ${C.border}`, borderRadius: 10, fontSize: FS.body, background: 'white', outline: 'none', boxSizing: 'border-box' };
const lab: React.CSSProperties = { fontSize: FS.label, fontWeight: 600, color: '#334155', marginBottom: 6, display: 'block' };
const errTxt: React.CSSProperties = { color: '#DC2626', fontSize: FS.small, marginTop: 4 };
const grid2: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 20 };
const sectionTitle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: FS.title, color: C.navy, background: '#EFF6FF', padding: '14px 18px', borderRadius: 10, marginBottom: 22 };

// Full-screen layer: escapes any padding / transform / zoom from parent layouts
const fullScreenLayer: React.CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 9999, overflowY: 'auto',
  background: C.bg, fontFamily: 'Segoe UI, system-ui', fontSize: FS.body,
};

const INITIAL = {
  fullName: '', dob: '', phone: '', email: '', gender: '', nationality: 'Indian',
  tenthBoard: '', tenthYear: '', tenthPct: '', twelfthBoard: '', twelfthYear: '', twelfthPct: '',
  gradUniv: '', gradYear: '', gradPct: '',
  holderName: '', accountNumber: '', confirmAccountNumber: '', ifsc: '', bankName: '', branchName: '',
  currentAddress: '', permanentAddress: '', sameAddr: false, city: '', state: '', pin: '',
};

// Keep only keys the form knows about (used when restoring previously submitted details)
const pickKnown = (src: any = {}) =>
  Object.fromEntries(Object.entries(src || {}).filter(([k]) => k in INITIAL));

// Drop focus from whatever field is active (closes a lingering date picker)
const blurActive = () => (document.activeElement as HTMLElement | null)?.blur?.();

export default function CandidateDocumentsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);

  const [session, setSession] = useState<{ state: string; candidateName?: string; jobRole?: string; expiresAt?: number; reuploadReason?: string } | null>(null);
  const [step, setStep]       = useState(0);
  const [f, setF]             = useState({ ...INITIAL });
  const [errs, setErrs]       = useState<Errs>({});
  const [uploads, setUploads] = useState<Record<string, Uploaded>>({});
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [docErr, setDocErr]   = useState<Errs>({});
  const [agree, setAgree]     = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr]   = useState('');
  const [done, setDone]       = useState(false);

  const set = (k: keyof typeof INITIAL, v: any) => {
    setF(p => ({ ...p, [k]: v }));
    if (errs[k]) setErrs(e => ({ ...e, [k]: '' }));
  };

  // ── Load session (and prefill anything the candidate submitted earlier) ──
  useEffect(() => {
    fetch(`/api/documents/session?token=${encodeURIComponent(token)}`)
      .then(r => r.json())
      .then(d => {
        setSession(d);
        if (d.state !== 'valid') return;

        const saved = d.details || {};
        const bank = pickKnown(saved.bank) as any;
        const addr = pickKnown(saved.address) as any;

        setF(p => ({
          ...p,
          fullName: d.candidateName || '',
          email: d.candidateEmail || '',
          phone: String(d.candidatePhone || '').replace(/\D/g, '').slice(-10),
          // previously submitted answers win over the defaults above
          ...pickKnown(saved.personal),
          ...pickKnown(saved.education),
          ...bank,
          confirmAccountNumber: bank.accountNumber || '',
          ...addr,
          sameAddr: !!addr.currentAddress && addr.currentAddress === addr.permanentAddress,
        }));

        // Keep earlier uploads so the candidate only replaces what HR flagged
        if (Array.isArray(d.previousDocuments) && d.previousDocuments.length) {
          const prev: Record<string, Uploaded> = {};
          d.previousDocuments.forEach((x: any) => {
            if (x.key && x.path) prev[x.key] = { path: x.path, name: x.name, size: x.size, contentType: x.contentType || '' };
          });
          setUploads(prev);
        }
      })
      .catch(() => setSession({ state: 'invalid' }));
  }, [token]);

  // ── Validation per step ──
  const validate = (s: number): Errs => {
    const e: Errs = {};
    const req = (k: keyof typeof INITIAL, msg = 'Required') => { if (!String(f[k]).trim()) e[k] = msg; };
    if (s === 0) {
      (['fullName', 'dob', 'gender', 'nationality'] as const).forEach(k => req(k));
      if (!/^[6-9]\d{9}$/.test(f.phone)) e.phone = 'Enter a valid 10-digit phone number';
      if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = 'Enter a valid email';
    }
    if (s === 1) {
      (['tenthBoard', 'tenthYear', 'tenthPct', 'twelfthBoard', 'twelfthYear', 'twelfthPct', 'gradUniv', 'gradYear', 'gradPct'] as const).forEach(k => req(k));
      // Passing years: chronological order + max 2-year gap (shown under the later year)
      Object.entries(validateEducationYears(f)).forEach(([k, msg]) => { if (!e[k]) e[k] = msg; });
    }
    if (s === 2) {
      (['holderName', 'branchName', 'bankName'] as const).forEach(k => req(k));
      if (!/^\d{9,18}$/.test(f.accountNumber)) e.accountNumber = 'Enter a valid account number (9–18 digits)';
      if (f.confirmAccountNumber !== f.accountNumber) e.confirmAccountNumber = 'Account numbers do not match';
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(f.ifsc)) e.ifsc = 'Enter a valid IFSC (e.g. SBIN0001234)';
    }
    if (s === 3) {
      DOCUMENT_REQUIREMENTS.forEach(d => { if (d.required && !uploads[d.key]) e[d.key] = 'Required'; });
      if (Object.keys(progress).length) e._busy = 'Please wait for uploads to finish.';
    }
    if (s === 4) {
      req('currentAddress'); req('city'); req('state');
      if (!f.sameAddr) req('permanentAddress');
      if (!/^\d{6}$/.test(f.pin)) e.pin = 'Enter a 6-digit PIN code';
    }
    return e;
  };

  const next = () => {
    blurActive(); // close any open date picker before moving on
    const e = validate(step);
    setErrs(e);
    if (Object.keys(e).length === 0) { setStep(s => s + 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };

  // ── Upload a single file straight to Backblaze B2 via presigned URL ──
  const handleFile = async (key: string, file?: File | null) => {
    if (!file) return;
    setDocErr(e => ({ ...e, [key]: '' }));
    setErrs(e => ({ ...e, [key]: '', _busy: '' }));
    if (!ALLOWED_DOC_TYPES.includes(file.type)) return setDocErr(e => ({ ...e, [key]: 'Only PDF, JPG or PNG files are allowed.' }));
    if (file.size > MAX_DOC_BYTES) return setDocErr(e => ({ ...e, [key]: 'File must be 5 MB or smaller.' }));
    try {
      setProgress(p => ({ ...p, [key]: 1 }));
      const res = await fetch('/api/documents/upload-url', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, docKey: key, fileName: file.name, contentType: file.type, size: file.size }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start upload.');

      await new Promise<void>((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open('PUT', data.uploadUrl);
        // Send exactly the headers the server signed (just Content-Type)
        const headers: Record<string, string> = data.requiredHeaders || { 'Content-Type': file.type };
        Object.entries(headers).forEach(([h, v]) => x.setRequestHeader(h, v));
        x.upload.onprogress = ev => {
          if (ev.lengthComputable) setProgress(p => ({ ...p, [key]: Math.max(1, Math.round((ev.loaded / ev.total) * 100)) }));
        };
        x.onload = () => {
          if (x.status >= 200 && x.status < 300) return resolve();
          console.error('[upload] Storage rejected the PUT', x.status, x.responseText);
          reject(new Error(`Upload was rejected by storage (HTTP ${x.status}). Please try again or contact HR.`));
        };
        x.onerror = () => {
          // Browsers hide the real reason. Usually the bucket has no CORS rule for this origin.
          console.error('[upload] PUT blocked before reaching storage. Check the B2 bucket CORS rules for origin:', window.location.origin);
          reject(new Error('Upload was blocked. Please try again, or contact HR if it keeps failing.'));
        };
        x.send(file);
      });
      setUploads(u => ({ ...u, [key]: { path: data.path, name: file.name, size: file.size, contentType: file.type } }));
    } catch (e: any) {
      setDocErr(d => ({ ...d, [key]: e.message || 'Upload failed.' }));
    } finally {
      setProgress(p => { const n = { ...p }; delete n[key]; return n; });
    }
  };

  // ── Submit ──
  const submit = async () => {
    if (!agree) { setSubmitErr('Please confirm the declaration.'); return; }
    setSubmitErr(''); setSubmitting(true);
    try {
      const details = {
        personal:  { fullName: f.fullName.trim(), dob: f.dob, phone: f.phone, email: f.email.trim(), gender: f.gender, nationality: f.nationality },
        education: { tenthBoard: f.tenthBoard, tenthYear: f.tenthYear, tenthPct: f.tenthPct, twelfthBoard: f.twelfthBoard, twelfthYear: f.twelfthYear, twelfthPct: f.twelfthPct, gradUniv: f.gradUniv, gradYear: f.gradYear, gradPct: f.gradPct },
        bank:      { holderName: f.holderName.trim(), accountNumber: f.accountNumber, ifsc: f.ifsc, bankName: f.bankName.trim(), branchName: f.branchName.trim() },
        address:   { currentAddress: f.currentAddress.trim(), permanentAddress: (f.sameAddr ? f.currentAddress : f.permanentAddress).trim(), city: f.city.trim(), state: f.state.trim(), pin: f.pin },
      };
      const res = await fetch('/api/documents/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, details, documents: uploads }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed.');
      setDone(true);
    } catch (e: any) {
      setSubmitErr(e.message || 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Small render helpers (functions, not components, so inputs keep focus) ──
  const text = (
    k: keyof typeof INITIAL,
    label: string,
    o: { type?: string; ph?: string; upper?: boolean; max?: number; digits?: boolean; maxDate?: string } = {},
  ) => (
    <div>
      <label htmlFor={`f-${k}`} style={lab}>{label} <span style={{ color: '#DC2626' }}>*</span></label>
      {o.type === 'date' ? (
        <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 10 }}>
          <Calendar
            className="h-5 w-5"
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#9CA3AF', pointerEvents: 'none', zIndex: 1 }}
          />
          <input
            id={`f-${k}`}
            type="date"
            value={f[k] as string}
            max={o.maxDate}
            onChange={e => set(k, e.target.value)}
            style={{ ...inp, paddingLeft: 42, borderColor: errs[k] ? '#FCA5A5' : C.border }}
          />
        </div>
      ) : (
        <input
          id={`f-${k}`}
          type={o.type || 'text'} value={f[k] as string} placeholder={o.ph}
          maxLength={o.max}
          onChange={e => {
            let v = e.target.value;
            if (o.upper) v = v.toUpperCase();
            if (o.digits) v = v.replace(/\D/g, '');
            set(k, v);
          }}
          style={{ ...inp, borderColor: errs[k] ? '#FCA5A5' : C.border }}
        />
      )}
      {errs[k] && <p style={errTxt}>{errs[k]}</p>}
    </div>
  );
  const select = (k: keyof typeof INITIAL, label: string, options: string[], ph = 'Select') => (
    <div>
      <label htmlFor={`f-${k}`} style={lab}>{label} <span style={{ color: '#DC2626' }}>*</span></label>
      <select
        id={`f-${k}`}
        value={f[k] as string}
        onMouseDown={blurActive}
        onChange={e => set(k, e.target.value)}
        style={{ ...inp, borderColor: errs[k] ? '#FCA5A5' : C.border }}
      >
        <option value="">{ph}</option>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      {errs[k] && <p style={errTxt}>{errs[k]}</p>}
    </div>
  );
  const fmtSize = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

  // ── Early states ──
  const Shell = ({ children }: { children: React.ReactNode }) => (
    <div style={{ ...fullScreenLayer, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ background: 'white', borderRadius: 16, padding: '44px 40px', maxWidth: 540, textAlign: 'center', boxShadow: '0 4px 24px rgba(15,23,42,.08)' }}>{children}</div>
    </div>
  );

  if (!session) return <Shell><p style={{ color: C.muted, fontSize: FS.body }}>Loading…</p></Shell>;

  if (done) return (
    <Shell>
      <div style={{ fontSize: 56 }}>✅</div>
      <h2 style={{ margin: '14px 0 8px', color: '#065F46', fontSize: 26 }}>Submitted for verification</h2>
      <p style={{ color: C.muted, fontSize: FS.body, lineHeight: 1.6 }}>Thank you, {f.fullName.split(' ')[0]}! Our HR team has been notified and will review your documents shortly. You can close this page.</p>
    </Shell>
  );

  if (session.state !== 'valid') {
    const msg: Record<string, [string, string, string]> = {
      invalid:   ['🔒', 'Invalid link', 'This link is not valid. Please use the link from your email, or contact HR.'],
      expired:   ['⌛', 'Link expired', 'This secure link has expired. Please contact HR to receive a new one.'],
      submitted: ['✅', 'Already submitted', 'Your documents have already been submitted and are with HR for verification.'],
      closed:    ['ℹ️', 'Link no longer active', 'Document collection is not open for this application. Please contact HR.'],
    };
    const [icon, title, body] = msg[session.state] || msg.invalid;
    return <Shell><div style={{ fontSize: 52 }}>{icon}</div><h2 style={{ margin: '14px 0 8px', fontSize: 26 }}>{title}</h2><p style={{ color: C.muted, fontSize: FS.body, lineHeight: 1.6 }}>{body}</p></Shell>;
  }

  // ── Main wizard ──
  const permanent = f.sameAddr ? f.currentAddress : f.permanentAddress;
  const maskedAcc = f.accountNumber ? `••••${f.accountNumber.slice(-4)}` : '';
  const todayStr  = new Date().toISOString().split('T')[0];

  return (
    <div style={fullScreenLayer}>
      <div style={{ width: '100%', minHeight: '100vh', background: 'white', display: 'flex', flexDirection: 'column' }}>

        {/* Header */}
        <div style={{ background: `linear-gradient(135deg, ${C.navy}, #0E5AA7)`, color: 'white', padding: '22px 40px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: FS.h1, fontWeight: 700 }}>📄 Document Verification – Candidate Details</h1>
            <p style={{ margin: '6px 0 0', fontSize: FS.sub, opacity: 0.9 }}>
              {step === 3 ? 'Please upload the required documents.' : 'Please fill in your details for verification.'}
              {session.jobRole ? ` • ${session.jobRole}` : ''}
            </p>
          </div>
          <span style={{ background: 'rgba(255,255,255,.15)', padding: '8px 18px', borderRadius: 999, fontSize: FS.label, fontWeight: 600 }}>🎓 For Freshers / Interns</span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', flex: 1 }}>
          {/* Stepper */}
          <div style={{ width: 310, padding: '36px 26px', borderRight: `1px solid ${C.border}`, flexShrink: 0, background: '#FAFBFD' }}>
            {STEPS.map((s, i) => {
              const isDone = i < step, active = i === step;
              return (
                <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 26 }}>
                  <div style={{
                    width: 34, height: 34, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 16, fontWeight: 700,
                    background: isDone ? '#16A34A' : active ? C.blue : 'white',
                    color: isDone || active ? 'white' : C.muted,
                    border: isDone || active ? 'none' : `1.5px solid ${C.border}`,
                  }}>{isDone ? '✓' : i + 1}</div>
                  <span style={{ fontSize: FS.stepper, fontWeight: active ? 700 : 500, color: active ? C.blue : '#475569' }}>{s}</span>
                </div>
              );
            })}
          </div>

          {/* Content — keyed by step so fields remount cleanly */}
          <div key={step} style={{ flex: 1, minWidth: 320, padding: '36px 48px', display: 'flex', flexDirection: 'column' }}>

            {/* HR re-upload message */}
            {session.reuploadReason && (
              <div style={{ maxWidth: 1200, margin: '0 auto 20px', width: '100%', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: '14px 18px', color: '#92400E', fontSize: FS.body }}>
                <strong>⚠ HR requested a re-upload:</strong> {session.reuploadReason}
              </div>
            )}

            <div style={{ flex: 1, width: '100%', maxWidth: 1200, margin: '0 auto' }}>

              {step === 0 && (
                <>
                  <div style={sectionTitle}>👤 Personal Details</div>
                  <div style={grid2}>
                    {text('fullName', 'Full Name', { ph: 'Enter your full name' })}
                    {text('dob', 'Date of Birth', { type: 'date', maxDate: todayStr })}
                    {text('phone', 'Phone Number', { ph: 'Enter 10-digit phone number', max: 10, digits: true })}
                    {text('email', 'Email ID', { type: 'email', ph: 'Enter your email address' })}
                    {select('gender', 'Gender', ['Male', 'Female', 'Other', 'Prefer not to say'], 'Select Gender')}
                    {select('nationality', 'Nationality', ['Indian', 'Other'])}
                  </div>
                </>
              )}

              {step === 1 && (
                <>
                  <div style={sectionTitle}>🎓 Educational Details</div>
                  {[
                    { name: '10th Class', b: 'tenthBoard', y: 'tenthYear', p: 'tenthPct', bl: 'Board', ph: 'Enter board name' },
                    { name: 'Intermediate (12th)', b: 'twelfthBoard', y: 'twelfthYear', p: 'twelfthPct', bl: 'Board', ph: 'Enter board name' },
                    { name: 'B.Tech / Graduation', b: 'gradUniv', y: 'gradYear', p: 'gradPct', bl: 'University', ph: 'Enter university name' },
                  ].map(r => (
                    <div key={r.name} style={{ marginBottom: 26 }}>
                      <p style={{ fontWeight: 700, fontSize: 19, margin: '0 0 12px', color: '#1E293B' }}>{r.name}</p>
                      <div style={{ ...grid2, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
                        {text(r.b as any, `Board / ${r.bl}`, { ph: r.ph })}
                        {select(r.y as any, 'Year of Passing', YEARS, 'Select Year')}
                        {text(r.p as any, 'Percentage / CGPA', { ph: 'Enter % / CGPA' })}
                      </div>
                    </div>
                  ))}
                </>
              )}

              {step === 2 && (
                <>
                  <div style={sectionTitle}>🏦 Bank Account Details</div>
                  <div style={grid2}>
                    {text('holderName', 'Account Holder Name', { ph: 'Enter account holder name' })}
                    {text('accountNumber', 'Account Number', { ph: 'Enter account number', digits: true, max: 18 })}
                    {text('confirmAccountNumber', 'Confirm Account Number', { ph: 'Re-enter account number', digits: true, max: 18 })}
                    {text('ifsc', 'IFSC Code', { ph: 'Enter IFSC code', upper: true, max: 11 })}
                    {text('bankName', 'Bank Name', { ph: 'Enter bank name' })}
                    {text('branchName', 'Branch Name', { ph: 'Enter branch name' })}
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <div style={sectionTitle}>📤 Document Verification</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 22 }}>
                    {DOCUMENT_REQUIREMENTS.map((d, i) => {
                      const up = uploads[d.key];
                      const pr = progress[d.key];
                      const color = ICON_COLORS[i % ICON_COLORS.length];
                      const bad = errs[d.key] || docErr[d.key];
                      return (
                        <div key={d.key}>
                          <p style={{ ...lab, marginBottom: 8 }}>{d.label} {d.required && <span style={{ color: '#DC2626' }}>*</span>}</p>
                          <input id={`file-${d.key}`} type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }}
                            onChange={e => { handleFile(d.key, e.target.files?.[0]); e.target.value = ''; }} />
                          <div style={{
                            border: `1.5px ${up ? 'solid' : 'dashed'} ${bad ? '#FCA5A5' : up ? '#86EFAC' : '#CBD5E1'}`,
                            background: up ? '#F0FDF4' : '#F8FAFC', borderRadius: 12, padding: 16,
                            display: 'flex', alignItems: 'center', gap: 14, minHeight: 92,
                          }}>
                            <div style={{ width: 48, height: 48, borderRadius: 10, background: `${color}1A`, color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24, flexShrink: 0 }}>
                              {up ? '✓' : '📄'}
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              {pr ? (
                                <>
                                  <p style={{ margin: 0, fontSize: FS.body, fontWeight: 600 }}>Uploading… {pr}%</p>
                                  <div style={{ height: 7, background: '#E2E8F0', borderRadius: 4, marginTop: 8 }}>
                                    <div style={{ height: '100%', width: `${pr}%`, background: C.blue, borderRadius: 4, transition: 'width .2s' }} />
                                  </div>
                                </>
                              ) : up ? (
                                <>
                                  <p style={{ margin: 0, fontSize: FS.body, fontWeight: 600, wordBreak: 'break-all' }}>{up.name}</p>
                                  <p style={{ margin: '4px 0 0', fontSize: FS.small, color: C.muted }}>
                                    {fmtSize(up.size)} •{' '}
                                    <label htmlFor={`file-${d.key}`} style={{ color: C.blue, cursor: 'pointer', fontWeight: 600 }}>Replace</label> •{' '}
                                    <button type="button" onClick={() => setUploads(u => { const n = { ...u }; delete n[d.key]; return n; })}
                                      style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: FS.small, fontWeight: 600, padding: 0 }}>Remove</button>
                                  </p>
                                </>
                              ) : (
                                <label htmlFor={`file-${d.key}`} style={{ cursor: 'pointer', display: 'block' }}>
                                  <p style={{ margin: 0, fontSize: FS.body, fontWeight: 700 }}>Click to upload</p>
                                  <p style={{ margin: '4px 0 0', fontSize: FS.small, color: C.muted }}>PDF, JPG, PNG (Max 5 MB)</p>
                                </label>
                              )}
                            </div>
                          </div>
                          {bad && <p style={errTxt}>{bad}</p>}
                        </div>
                      );
                    })}
                  </div>
                  {errs._busy && <p style={errTxt}>{errs._busy}</p>}
                </>
              )}

              {step === 4 && (
                <>
                  <div style={sectionTitle}>📍 Address Details</div>
                  <div style={grid2}>
                    <div>
                      <label htmlFor="f-currentAddress" style={lab}>Current Address <span style={{ color: '#DC2626' }}>*</span></label>
                      <textarea id="f-currentAddress" value={f.currentAddress} onChange={e => set('currentAddress', e.target.value)} placeholder="Enter your current address"
                        style={{ ...inp, minHeight: 110, resize: 'vertical', borderColor: errs.currentAddress ? '#FCA5A5' : C.border }} />
                      {errs.currentAddress && <p style={errTxt}>{errs.currentAddress}</p>}
                    </div>
                    <div>
                      <div style={{ ...lab, display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <label htmlFor="f-permanentAddress">Permanent Address <span style={{ color: '#DC2626' }}>*</span></label>
                        <label htmlFor="f-sameAddr" style={{ fontWeight: 500, fontSize: FS.small, cursor: 'pointer' }}>
                          <input id="f-sameAddr" type="checkbox" checked={f.sameAddr} onChange={e => set('sameAddr', e.target.checked)} style={{ marginRight: 6 }} />Same as current address
                        </label>
                      </div>
                      <textarea id="f-permanentAddress" value={f.sameAddr ? f.currentAddress : f.permanentAddress} disabled={f.sameAddr}
                        onChange={e => set('permanentAddress', e.target.value)} placeholder="Enter your permanent address"
                        style={{ ...inp, minHeight: 110, resize: 'vertical', background: f.sameAddr ? '#F1F5F9' : 'white', borderColor: errs.permanentAddress ? '#FCA5A5' : C.border }} />
                      {errs.permanentAddress && <p style={errTxt}>{errs.permanentAddress}</p>}
                    </div>
                    {text('city', 'City', { ph: 'Enter city' })}
                    {text('state', 'State', { ph: 'Enter state' })}
                    {text('pin', 'PIN Code', { ph: 'Enter PIN code', digits: true, max: 6 })}
                  </div>
                </>
              )}

              {step === 5 && (
                <>
                  <div style={sectionTitle}>✅ Review &amp; Submit</div>
                  {[
                    { t: '👤 Personal', rows: [['Name', f.fullName], ['Date of Birth', f.dob], ['Phone', f.phone], ['Email', f.email], ['Gender', f.gender], ['Nationality', f.nationality]] },
                    { t: '🎓 Education', rows: [['10th', `${f.tenthBoard} • ${f.tenthYear} • ${f.tenthPct}`], ['12th', `${f.twelfthBoard} • ${f.twelfthYear} • ${f.twelfthPct}`], ['Graduation', `${f.gradUniv} • ${f.gradYear} • ${f.gradPct}`]] },
                    { t: '🏦 Bank', rows: [['Holder', f.holderName], ['Account', maskedAcc], ['IFSC', f.ifsc], ['Bank / Branch', `${f.bankName} / ${f.branchName}`]] },
                    { t: '📍 Address', rows: [['Current', f.currentAddress], ['Permanent', permanent], ['City / State / PIN', `${f.city}, ${f.state} - ${f.pin}`]] },
                  ].map(sec => (
                    <div key={sec.t} style={{ border: `1px solid ${C.border}`, borderRadius: 12, padding: '16px 20px', marginBottom: 16 }}>
                      <p style={{ margin: '0 0 10px', fontWeight: 700, fontSize: 19, color: '#1E293B' }}>{sec.t}</p>
                      {sec.rows.map(([k, v]) => (
                        <div key={k} style={{ display: 'flex', gap: 12, fontSize: FS.body, marginBottom: 6 }}>
                          <span style={{ color: C.muted, width: 170, flexShrink: 0 }}>{k}</span>
                          <span style={{ color: '#0F172A', wordBreak: 'break-word' }}>{v || '—'}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                  <div style={{ border: `1px solid ${C.border}`, borderRadius: 12, padding: '16px 20px', marginBottom: 18 }}>
                    <p style={{ margin: '0 0 10px', fontWeight: 700, fontSize: 19, color: '#1E293B' }}>📎 Documents ({Object.keys(uploads).length})</p>
                    {DOCUMENT_REQUIREMENTS.filter(d => uploads[d.key]).map(d => (
                      <div key={d.key} style={{ display: 'flex', gap: 12, fontSize: FS.body, marginBottom: 6 }}>
                        <span style={{ color: C.muted, width: 260, flexShrink: 0 }}>{d.label}</span>
                        <span style={{ wordBreak: 'break-all' }}>{uploads[d.key].name}</span>
                      </div>
                    ))}
                  </div>
                  <label style={{ display: 'flex', gap: 10, fontSize: FS.body, color: '#334155', alignItems: 'flex-start' }}>
                    <input type="checkbox" checked={agree} onChange={e => { setAgree(e.target.checked); setSubmitErr(''); }} style={{ marginTop: 5, width: 18, height: 18 }} />
                    I declare that the information and documents provided are true and correct to the best of my knowledge.
                  </label>
                  {submitErr && <p style={{ ...errTxt, fontSize: FS.body, marginTop: 12 }}>⚠ {submitErr}</p>}
                </>
              )}
            </div>

            {/* Footer buttons */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 36, width: '100%', maxWidth: 1200, marginLeft: 'auto', marginRight: 'auto', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: FS.small, fontWeight: 700, color: '#7C3AED', letterSpacing: '.04em' }}>SMARTHIRE – AI POWERED RECRUITMENT PLATFORM</span>
              <div style={{ display: 'flex', gap: 12 }}>
                {step > 0 && (
                  <button type="button" onClick={() => { blurActive(); setStep(s => s - 1); setErrs({}); }} disabled={submitting}
                    style={{ padding: '13px 28px', fontSize: FS.button, borderRadius: 10, border: `1px solid ${C.border}`, background: 'white', fontWeight: 600, cursor: 'pointer' }}>← Back</button>
                )}
                {step < 5 ? (
                  <button type="button" onClick={next} style={{ padding: '13px 32px', fontSize: FS.button, borderRadius: 10, border: 'none', background: C.blue, color: 'white', fontWeight: 700, cursor: 'pointer' }}>Next →</button>
                ) : (
                  <button type="button" onClick={submit} disabled={submitting}
                    style={{ padding: '13px 32px', fontSize: FS.button, borderRadius: 10, border: 'none', background: submitting ? '#93C5FD' : C.blue, color: 'white', fontWeight: 700, cursor: submitting ? 'not-allowed' : 'pointer' }}>
                    {submitting ? 'Submitting…' : 'Submit for Verification'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}