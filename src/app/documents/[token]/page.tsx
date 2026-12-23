'use client';

import React, { use, useEffect, useState } from 'react';
import { Calendar, Camera, Plus, Trash2 } from 'lucide-react';
import { DOCUMENT_REQUIREMENTS, MAX_DOC_BYTES, ALLOWED_DOC_TYPES, normalizeCompany, type DocRequirement, type EmploymentType } from '@/lib/documentRequirements';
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

// ── Candidate photo: resized in the browser so the saved record stays small ──
type Photo = { name: string; type: string; data: string };
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_MAX_INPUT_BYTES = 5 * 1024 * 1024;
const PHOTO_MAX_SIDE = 400;

function resizePhoto(file: File): Promise<Photo> {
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
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve({ name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be read. Please choose another photo.')); };
    img.src = url;
  });
}

// ── References ──
type Reference = { name: string; phone: string };
const EMPTY_REF: Reference = { name: '', phone: '' };

// ── Employment: one experience certificate per company ──
type Company = { id: string; name: string; fromResume: boolean };
const uid = () => Math.random().toString(36).slice(2, 10);
const newCompany = (name = '', fromResume = false): Company => ({ id: uid(), name, fromResume });

// Drop focus from whatever field is active (closes a lingering date picker)
const blurActive = () => (document.activeElement as HTMLElement | null)?.blur?.();

export default function CandidateDocumentsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);

  const [session, setSession] = useState<{ state: string; candidateName?: string; jobRole?: string; expiresAt?: number; reuploadReason?: string } | null>(null);
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ ...INITIAL });
  const [errs, setErrs] = useState<Errs>({});
  const [uploads, setUploads] = useState<Record<string, Uploaded>>({});
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [docErr, setDocErr] = useState<Errs>({});
  const [agree, setAgree] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState('');
  const [done, setDone] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);                              // newly picked photo
  const [existingPhoto, setExistingPhoto] = useState<{ type: string; data: string } | null>(null); // already on file
  const [refs, setRefs] = useState<Reference[]>([{ ...EMPTY_REF }]);
  const [empType, setEmpType] = useState<EmploymentType>('Fresher');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [resumeCompanies, setResumeCompanies] = useState<string[]>([]);
  const [extraSlots, setExtraSlots] = useState<Record<string, string[]>>({});   // "+" slots for multi-file docs (e.g. offer letters)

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

        // Photo already on the candidate record (from Candidate Evaluation or an earlier submission)
        if (d.candidatePhoto?.data) setExistingPhoto({ type: d.candidatePhoto.type || 'image/jpeg', data: d.candidatePhoto.data });

        // References submitted earlier
        if (Array.isArray(saved.references) && saved.references.length) {
          setRefs(saved.references.map((r: any) => ({
            name: String(r?.name || ''), phone: String(r?.phone || '').replace(/\D/g, '').slice(-10),
          })));
        }

        // Fresher / Experienced + companies (every company on the resume needs a certificate)
        const rc: string[] = Array.isArray(d.resumeCompanies) ? d.resumeCompanies : [];
        setResumeCompanies(rc);
        const savedEmp = saved.employment || {};
        // Opens on Experienced; freshers switch the tab themselves (an earlier choice is kept)
        const type: EmploymentType = savedEmp.type === 'Fresher' ? 'Fresher' : 'Experienced';
        setEmpType(type);
        const list: Company[] = (Array.isArray(savedEmp.companies) ? savedEmp.companies : [])
          .filter((c: any) => c?.id && /^[a-z0-9]{1,16}$/i.test(c.id))
          .map((c: any) => ({ id: c.id, name: String(c.name || ''), fromResume: false }));
        rc.forEach(name => {
          const hit = list.find(c => normalizeCompany(c.name) === normalizeCompany(name));
          if (hit) hit.fromResume = true; else list.push(newCompany(name, true));
        });
        if (!list.length) list.push(newCompany());
        setCompanies(list);

        // Keep earlier uploads so the candidate only replaces what HR flagged
        const slots: Record<string, string[]> = {};
        if (Array.isArray(d.previousDocuments) && d.previousDocuments.length) {
          const prev: Record<string, Uploaded> = {};
          d.previousDocuments.forEach((x: any) => {
            if (!x.key || !x.path) return;
            let key = String(x.key);
            const [base, suffix] = key.split('__');
            const req = DOCUMENT_REQUIREMENTS.find(r => r.key === base);
            if (base === 'experience' && !suffix) key = `experience__${list[0].id}`;        // older single-file upload
            else if (req?.multiple && base !== 'experience') {
              const id = suffix || uid();
              key = `${base}__${id}`;
              slots[base] = [...(slots[base] || []), id];
            }
            prev[key] = { path: x.path, name: x.name, size: x.size, contentType: x.contentType || '' };
          });
          setUploads(prev);
        }
        DOCUMENT_REQUIREMENTS.filter(r => r.multiple && r.key !== 'experience').forEach(r => {
          if (!slots[r.key]?.length) slots[r.key] = [uid()];
        });
        setExtraSlots(slots);
      })
      .catch(() => setSession({ state: 'invalid' }));
  }, [token]);

  // ── Document slots for the current Fresher / Experienced choice ──
  const isExperienced = empType === 'Experienced';
  type Slot = { key: string; label: string; required: boolean };
  const visibleReqs = DOCUMENT_REQUIREMENTS.filter(d => !d.experiencedOnly || isExperienced);
  const slotsFor = (d: DocRequirement): Slot[] => {
    if (d.key === 'experience') {
      return companies.map(c => ({ key: `experience__${c.id}`, label: `${d.label}${c.name.trim() ? ` – ${c.name.trim()}` : ''}`, required: true }));
    }
    if (d.multiple) {
      const ids = extraSlots[d.key] || [];
      return ids.map((id, i) => ({ key: `${d.key}__${id}`, label: ids.length > 1 ? `${d.label} ${i + 1}` : d.label, required: false }));
    }
    return [{ key: d.key, label: d.label, required: d.required || (isExperienced && !!d.requiredForExperienced) }];
  };
  const allSlots = visibleReqs.flatMap(slotsFor);

  const switchType = (t: EmploymentType) => {
    setEmpType(t);
    setErrs({});
    if (t === 'Experienced' && !companies.length) setCompanies([newCompany()]);
  };

  // ── Validation per step ──
  const validate = (s: number): Errs => {
    const e: Errs = {};
    const req = (k: keyof typeof INITIAL, msg = 'Required') => { if (!String(f[k]).trim()) e[k] = msg; };
    if (s === 0) {
      (['fullName', 'dob', 'gender', 'nationality'] as const).forEach(k => req(k));
      if (!/^[6-9]\d{9}$/.test(f.phone)) e.phone = 'Enter a valid 10-digit phone number';
      if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = 'Enter a valid email';
      if (!photo && !existingPhoto) e.photo = 'Please upload your photo';

      // References: every row shown must be complete (extra rows can be removed)
      const seen = new Set<string>();
      refs.forEach((r, i) => {
        if (!r.name.trim()) e[`ref-${i}-name`] = 'Required';
        if (!/^[6-9]\d{9}$/.test(r.phone)) e[`ref-${i}-phone`] = 'Enter a valid 10-digit phone number';
        else if (r.phone === f.phone) e[`ref-${i}-phone`] = 'Enter a reference other than yourself';
        else if (seen.has(r.phone)) e[`ref-${i}-phone`] = 'This number is already added';
        seen.add(r.phone);
      });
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
      allSlots.forEach(sl => { if (sl.required && !uploads[sl.key]) e[sl.key] = 'Required'; });
      if (isExperienced) {
        const names = new Set<string>();
        companies.forEach(c => {
          const n = normalizeCompany(c.name);
          if (!c.name.trim()) e[`company-${c.id}`] = 'Enter the company name';
          else if (names.has(n)) e[`company-${c.id}`] = 'This company is already added';
          names.add(n);
        });
      }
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

  // ── Photo ──
  const handlePhoto = async (file?: File | null) => {
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) { setErrs(e => ({ ...e, photo: 'Only JPG, PNG or WEBP images are allowed.' })); return; }
    if (file.size > PHOTO_MAX_INPUT_BYTES) { setErrs(e => ({ ...e, photo: 'Photo must be 5 MB or smaller.' })); return; }
    try {
      setPhoto(await resizePhoto(file));
      setErrs(e => ({ ...e, photo: '' }));
    } catch (err: any) {
      setErrs(e => ({ ...e, photo: err?.message || 'Could not process the photo.' }));
    }
  };

  // ── References ──
  const setRef = (i: number, k: keyof Reference, v: string) => {
    setRefs(rs => rs.map((r, j) => (j === i ? { ...r, [k]: k === 'phone' ? v.replace(/\D/g, '').slice(0, 10) : v } : r)));
    if (errs[`ref-${i}-${k}`]) setErrs(e => ({ ...e, [`ref-${i}-${k}`]: '' }));
  };
  const addRef = () => setRefs(rs => [...rs, { ...EMPTY_REF }]);

  // ── Companies / extra document slots ──
  const setCompanyName = (id: string, name: string) => {
    setCompanies(cs => cs.map(c => (c.id === id ? { ...c, name } : c)));
    if (errs[`company-${id}`]) setErrs(e => ({ ...e, [`company-${id}`]: '' }));
  };
  const addCompany = () => setCompanies(cs => [...cs, newCompany()]);
  const removeCompany = (id: string) => {
    setCompanies(cs => (cs.length > 1 ? cs.filter(c => c.id !== id) : cs));
    setUploads(u => { const n = { ...u }; delete n[`experience__${id}`]; return n; });
  };
  const addSlot = (reqKey: string) => setExtraSlots(sl => ({ ...sl, [reqKey]: [...(sl[reqKey] || []), uid()] }));
  const removeSlot = (reqKey: string, id: string) => {
    setExtraSlots(sl => ({ ...sl, [reqKey]: (sl[reqKey] || []).filter(x => x !== id) }));
    setUploads(u => { const n = { ...u }; delete n[`${reqKey}__${id}`]; return n; });
  };
  const removeRef = (i: number) => {
    setRefs(rs => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs));
    // row indexes shift, so clear reference errors; they are re-checked on Next
    setErrs(e => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('ref-'))));
  };

  // ── Submit ──
  const submit = async () => {
    if (!agree) { setSubmitErr('Please confirm the declaration.'); return; }
    setSubmitErr(''); setSubmitting(true);
    try {
      const details = {
        personal: { fullName: f.fullName.trim(), dob: f.dob, phone: f.phone, email: f.email.trim(), gender: f.gender, nationality: f.nationality },
        education: { tenthBoard: f.tenthBoard, tenthYear: f.tenthYear, tenthPct: f.tenthPct, twelfthBoard: f.twelfthBoard, twelfthYear: f.twelfthYear, twelfthPct: f.twelfthPct, gradUniv: f.gradUniv, gradYear: f.gradYear, gradPct: f.gradPct },
        bank: { holderName: f.holderName.trim(), accountNumber: f.accountNumber, ifsc: f.ifsc, bankName: f.bankName.trim(), branchName: f.branchName.trim() },
        address: { currentAddress: f.currentAddress.trim(), permanentAddress: (f.sameAddr ? f.currentAddress : f.permanentAddress).trim(), city: f.city.trim(), state: f.state.trim(), pin: f.pin },
        references: refs.map(r => ({ name: r.name.trim(), phone: r.phone })),
        employment: {
          type: empType,
          companies: isExperienced ? companies.map(c => ({ id: c.id, name: c.name.trim(), fromResume: c.fromResume })) : [],
        },
      };
      // Send only the files that belong to the current choice (e.g. no payslips for freshers)
      const documents = Object.fromEntries(allSlots.filter(sl => uploads[sl.key]).map(sl => [sl.key, uploads[sl.key]]));
      const res = await fetch('/api/documents/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, details, documents, ...(photo ? { photo } : {}) }),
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
  // One upload box (label, progress, file name, Replace / Remove)
  const docCard = (key: string, label: string, required: boolean, colorIdx: number) => {
    const up = uploads[key];
    const pr = progress[key];
    const color = ICON_COLORS[colorIdx % ICON_COLORS.length];
    const bad = errs[key] || docErr[key];
    return (
      <>
        <p style={{ ...lab, marginBottom: 8 }}>{label} {required && <span style={{ color: '#DC2626' }}>*</span>}</p>
        <input id={`file-${key}`} type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }}
          onChange={e => { handleFile(key, e.target.files?.[0]); e.target.value = ''; }} />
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
                  <label htmlFor={`file-${key}`} style={{ color: C.blue, cursor: 'pointer', fontWeight: 600 }}>Replace</label> •{' '}
                  <button type="button" onClick={() => setUploads(u => { const n = { ...u }; delete n[key]; return n; })}
                    style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: FS.small, fontWeight: 600, padding: 0 }}>Remove</button>
                </p>
              </>
            ) : (
              <label htmlFor={`file-${key}`} style={{ cursor: 'pointer', display: 'block' }}>
                <p style={{ margin: 0, fontSize: FS.body, fontWeight: 700 }}>Click to upload</p>
                <p style={{ margin: '4px 0 0', fontSize: FS.small, color: C.muted }}>PDF, JPG, PNG (Max 5 MB)</p>
              </label>
            )}
          </div>
        </div>
        {bad && <p style={errTxt}>{bad}</p>}
      </>
    );
  };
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
      invalid: ['🔒', 'Invalid link', 'This link is not valid. Please use the link from your email, or contact HR.'],
      expired: ['⌛', 'Link expired', 'This secure link has expired. Please contact HR to receive a new one.'],
      submitted: ['✅', 'Already submitted', 'Your documents have already been submitted and are with HR for verification.'],
      closed: ['ℹ️', 'Link no longer active', 'Document collection is not open for this application. Please contact HR.'],
    };
    const [icon, title, body] = msg[session.state] || msg.invalid;
    return <Shell><div style={{ fontSize: 52 }}>{icon}</div><h2 style={{ margin: '14px 0 8px', fontSize: 26 }}>{title}</h2><p style={{ color: C.muted, fontSize: FS.body, lineHeight: 1.6 }}>{body}</p></Shell>;
  }

  // ── Main wizard ──
  const permanent = f.sameAddr ? f.currentAddress : f.permanentAddress;
  const maskedAcc = f.accountNumber ? `••••${f.accountNumber.slice(-4)}` : '';
  const todayStr = new Date().toISOString().split('T')[0];
  const photoSrc = photo ? `data:${photo.type};base64,${photo.data}`
    : existingPhoto ? `data:${existingPhoto.type};base64,${existingPhoto.data}` : '';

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
          <div role="tablist" aria-label="Experience level" style={{ display: 'inline-flex', background: 'rgba(255,255,255,.15)', borderRadius: 999, padding: 4, gap: 4 }}>
            {(['Fresher', 'Experienced'] as EmploymentType[]).map(t => {
              const sel = empType === t;
              return (
                <button key={t} type="button" role="tab" aria-selected={sel} disabled={submitting} onClick={() => switchType(t)}
                  style={{
                    padding: '9px 22px', borderRadius: 999, border: 'none', cursor: 'pointer', fontSize: FS.label, fontWeight: 700,
                    background: sel ? 'white' : 'transparent', color: sel ? C.navy : 'white'
                  }}>
                  {t === 'Fresher' ? '🎓 Fresher' : '💼 Experienced'}
                </button>
              );
            })}
          </div>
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

                  {/* Photo */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 22, marginBottom: 26, flexWrap: 'wrap' }}>
                    <div style={{
                      width: 116, height: 116, borderRadius: '50%', overflow: 'hidden', flexShrink: 0,
                      border: `2px ${photoSrc ? 'solid' : 'dashed'} ${errs.photo ? '#FCA5A5' : photoSrc ? '#86EFAC' : '#CBD5E1'}`,
                      background: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {photoSrc
                        ? <img src={photoSrc} alt="Your photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <Camera style={{ width: 34, height: 34, color: '#94A3B8' }} />}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <p style={{ ...lab, marginBottom: 4 }}>Your Photo <span style={{ color: '#DC2626' }}>*</span></p>
                      <p style={{ margin: '0 0 10px', fontSize: FS.small, color: C.muted }}>
                        {photo
                          ? 'New photo selected.'
                          : existingPhoto
                            ? 'We already have your photo. You can replace it if needed.'
                            : 'Upload a clear, front-facing photo. JPG, PNG or WEBP, up to 5 MB.'}
                      </p>
                      <input id="file-photo" type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
                        onChange={e => { handlePhoto(e.target.files?.[0]); e.target.value = ''; }} />
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <label htmlFor="file-photo" style={{ padding: '9px 18px', borderRadius: 10, border: `1px solid ${C.blue}`, color: C.blue, fontWeight: 600, fontSize: FS.small, cursor: 'pointer', background: 'white' }}>
                          {photoSrc ? 'Change Photo' : 'Upload Photo'}
                        </label>
                        {photo && (
                          <button type="button" onClick={() => setPhoto(null)}
                            style={{ padding: '9px 14px', borderRadius: 10, border: 'none', background: 'none', color: '#DC2626', fontWeight: 600, fontSize: FS.small, cursor: 'pointer' }}>
                            {existingPhoto ? 'Keep previous photo' : 'Remove'}
                          </button>
                        )}
                      </div>
                      {errs.photo && <p style={errTxt}>{errs.photo}</p>}
                    </div>
                  </div>

                  <div style={grid2}>
                    {text('fullName', 'Full Name', { ph: 'Enter your full name' })}
                    {text('dob', 'Date of Birth', { type: 'date', maxDate: todayStr })}
                    {text('phone', 'Phone Number', { ph: 'Enter 10-digit phone number', max: 10, digits: true })}
                    {text('email', 'Email ID', { type: 'email', ph: 'Enter your email address' })}
                    {select('gender', 'Gender', ['Male', 'Female', 'Other', 'Prefer not to say'], 'Select Gender')}
                    {select('nationality', 'Nationality', ['Indian', 'Other'])}
                  </div>

                  <div style={{ ...sectionTitle, marginTop: 34 }}>👥 Reference Details</div>
                  <p style={{ margin: '-8px 0 18px', fontSize: FS.small, color: C.muted }}>
                    Add at least one person we can contact for a reference. Use + Add Reference to add more.
                  </p>
                  {refs.map((r, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) 44px', gap: 16, alignItems: 'start', marginBottom: 14 }}>
                      <div>
                        <label htmlFor={`ref-${i}-name`} style={lab}>Reference {refs.length > 1 ? i + 1 : ''} Name <span style={{ color: '#DC2626' }}>*</span></label>
                        <input id={`ref-${i}-name`} value={r.name} placeholder="Enter reference name"
                          onChange={e => setRef(i, 'name', e.target.value)}
                          style={{ ...inp, borderColor: errs[`ref-${i}-name`] ? '#FCA5A5' : C.border }} />
                        {errs[`ref-${i}-name`] && <p style={errTxt}>{errs[`ref-${i}-name`]}</p>}
                      </div>
                      <div>
                        <label htmlFor={`ref-${i}-phone`} style={lab}>Contact Number <span style={{ color: '#DC2626' }}>*</span></label>
                        <input id={`ref-${i}-phone`} value={r.phone} placeholder="Enter 10-digit phone number" inputMode="numeric" maxLength={10}
                          onChange={e => setRef(i, 'phone', e.target.value)}
                          style={{ ...inp, borderColor: errs[`ref-${i}-phone`] ? '#FCA5A5' : C.border }} />
                        {errs[`ref-${i}-phone`] && <p style={errTxt}>{errs[`ref-${i}-phone`]}</p>}
                      </div>
                      <div style={{ paddingTop: 30 }}>
                        {refs.length > 1 && (
                          <button type="button" onClick={() => removeRef(i)} aria-label={`Remove reference ${i + 1}`}
                            style={{ width: 44, height: 46, borderRadius: 10, border: `1px solid ${C.border}`, background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Trash2 style={{ width: 18, height: 18, color: '#DC2626' }} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <button type="button" onClick={addRef}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 10, border: `1px dashed ${C.blue}`, background: '#EFF6FF', color: C.blue, fontWeight: 600, fontSize: FS.small, cursor: 'pointer' }}>
                    <Plus style={{ width: 18, height: 18 }} /> Add Reference
                  </button>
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

                  {resumeCompanies.length > 0 && (
                    <div style={{ background: isExperienced ? '#EFF6FF' : '#FFFBEB', border: `1px solid ${isExperienced ? '#BFDBFE' : '#FDE68A'}`, color: isExperienced ? '#1E40AF' : '#92400E', borderRadius: 10, padding: '12px 16px', marginBottom: 20, fontSize: FS.small }}>
                      {isExperienced
                        ? <>Your resume lists {resumeCompanies.length} {resumeCompanies.length > 1 ? 'companies' : 'company'} (<strong>{resumeCompanies.join(', ')}</strong>). Please upload an experience certificate for each, and correct a company name below if it was read wrongly.</>
                        : <>Your resume lists work experience at <strong>{resumeCompanies.join(', ')}</strong>. If you have worked before, choose <strong>💼 Experienced</strong> at the top of the page.</>}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 22 }}>
                    {visibleReqs.filter(d => !d.multiple).map((d, i) => {
                      const sl = slotsFor(d)[0];
                      return <div key={sl.key}>{docCard(sl.key, sl.label, sl.required, i)}</div>;
                    })}
                  </div>

                  {/* Experience certificates: one per company */}
                  {isExperienced && (
                    <div style={{ marginTop: 32 }}>
                      <p style={{ fontWeight: 700, fontSize: 19, margin: '0 0 4px', color: '#1E293B' }}>💼 Experience Certificates <span style={{ color: '#DC2626' }}>*</span></p>
                      <p style={{ margin: '0 0 16px', fontSize: FS.small, color: C.muted }}>Upload one experience certificate for every company you have worked at.</p>
                      {companies.map((c, i) => (
                        <div key={c.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(300px, 1.4fr) 44px', gap: 16, alignItems: 'start', marginBottom: 18 }}>
                          <div>
                            <label htmlFor={`company-${c.id}`} style={lab}>Company Name <span style={{ color: '#DC2626' }}>*</span></label>
                            <input id={`company-${c.id}`} value={c.name} placeholder="Enter company name"
                              onChange={e => setCompanyName(c.id, e.target.value)}
                              style={{ ...inp, borderColor: errs[`company-${c.id}`] ? '#FCA5A5' : C.border }} />
                            {c.fromResume && <p style={{ margin: '4px 0 0', fontSize: FS.small, color: C.muted }}>Found on your resume. Correct the name if needed.</p>}
                            {errs[`company-${c.id}`] && <p style={errTxt}>{errs[`company-${c.id}`]}</p>}
                          </div>
                          <div>{docCard(`experience__${c.id}`, 'Experience Certificate', true, i + 1)}</div>
                          <div style={{ paddingTop: 34 }}>
                            {!c.fromResume && companies.length > 1 && (
                              <button type="button" onClick={() => removeCompany(c.id)} aria-label="Remove company"
                                style={{ width: 44, height: 46, borderRadius: 10, border: `1px solid ${C.border}`, background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Trash2 style={{ width: 18, height: 18, color: '#DC2626' }} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      <button type="button" onClick={addCompany}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 10, border: `1px dashed ${C.blue}`, background: '#EFF6FF', color: C.blue, fontWeight: 600, fontSize: FS.small, cursor: 'pointer' }}>
                        <Plus style={{ width: 18, height: 18 }} /> Add Another Experience Certificate
                      </button>
                    </div>
                  )}

                  {/* Other multi-file documents (offer letters) */}
                  {visibleReqs.filter(d => d.multiple && d.key !== 'experience').map(d => {
                    const ids = extraSlots[d.key] || [];
                    return (
                      <div key={d.key} style={{ marginTop: 32 }}>
                        <p style={{ fontWeight: 700, fontSize: 19, margin: '0 0 4px', color: '#1E293B' }}>📄 {d.label}s <span style={{ fontSize: FS.small, fontWeight: 500, color: C.muted }}>(optional)</span></p>
                        <p style={{ margin: '0 0 16px', fontSize: FS.small, color: C.muted }}>Add as many as you have.</p>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 22 }}>
                          {ids.map((id, i) => (
                            <div key={id}>
                              {docCard(`${d.key}__${id}`, ids.length > 1 ? `${d.label} ${i + 1}` : d.label, false, i + 2)}
                              {ids.length > 1 && (
                                <button type="button" onClick={() => removeSlot(d.key, id)}
                                  style={{ marginTop: 6, background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: FS.small, fontWeight: 600, padding: 0 }}>
                                  ✕ Remove this {d.label.toLowerCase()}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                        <button type="button" onClick={() => addSlot(d.key)}
                          style={{ marginTop: 16, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 10, border: `1px dashed ${C.blue}`, background: '#EFF6FF', color: C.blue, fontWeight: 600, fontSize: FS.small, cursor: 'pointer' }}>
                          <Plus style={{ width: 18, height: 18 }} /> Add Another {d.label}
                        </button>
                      </div>
                    );
                  })}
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
                  {photoSrc && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16 }}>
                      <img src={photoSrc} alt="Your photo" style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover', border: `2px solid ${C.border}` }} />
                      <span style={{ fontSize: FS.body, color: '#334155', fontWeight: 600 }}>{f.fullName}</span>
                    </div>
                  )}
                  {[
                    { t: '👤 Personal', rows: [['Name', f.fullName], ['Date of Birth', f.dob], ['Phone', f.phone], ['Email', f.email], ['Gender', f.gender], ['Nationality', f.nationality]] },
                    { t: '🎓 Education', rows: [['10th', `${f.tenthBoard} • ${f.tenthYear} • ${f.tenthPct}`], ['12th', `${f.twelfthBoard} • ${f.twelfthYear} • ${f.twelfthPct}`], ['Graduation', `${f.gradUniv} • ${f.gradYear} • ${f.gradPct}`]] },
                    { t: '🏦 Bank', rows: [['Holder', f.holderName], ['Account', maskedAcc], ['IFSC', f.ifsc], ['Bank / Branch', `${f.bankName} / ${f.branchName}`]] },
                    { t: '📍 Address', rows: [['Current', f.currentAddress], ['Permanent', permanent], ['City / State / PIN', `${f.city}, ${f.state} - ${f.pin}`]] },
                    { t: '👥 References', rows: refs.map((r, i) => [`Reference ${i + 1}`, `${r.name} • ${r.phone}`]) },
                    { t: '💼 Experience', rows: [['Type', empType], ...(isExperienced ? companies.map((c, i) => [`Company ${i + 1}`, c.name]) : [])] },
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
                    <p style={{ margin: '0 0 10px', fontWeight: 700, fontSize: 19, color: '#1E293B' }}>📎 Documents ({allSlots.filter(sl => uploads[sl.key]).length})</p>
                    {allSlots.filter(sl => uploads[sl.key]).map(sl => (
                      <div key={sl.key} style={{ display: 'flex', gap: 12, fontSize: FS.body, marginBottom: 6 }}>
                        <span style={{ color: C.muted, width: 320, flexShrink: 0 }}>{sl.label}</span>
                        <span style={{ wordBreak: 'break-all' }}>{uploads[sl.key].name}</span>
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