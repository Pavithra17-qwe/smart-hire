'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Calendar } from 'lucide-react';

export type OfferApprovalForm = {
  candidateName: string; candidateId: string; totalExperience: string; noticePeriod: string;
  designation: string; projectClient: string; workLocationMode: string; employmentType: string; joiningDate: string;
  currentCtc: string; expectedCtc: string; proposedCtc: string; fixed: string; variable: string; otherBenefits: string;
  backgroundCheck: string;
  roundsCleared: string; finalFeedback: string; recruiter: string;
  avpName: string; avpEmail: string;   // Business Head is requested only after the AVP approves
};

type Props = {
  open: boolean;
  candidate: any;
  actorName: string;
  onClose: () => void;
  /** Should throw (or reject) on failure; the modal shows the message. */
  onSubmit: (form: OfferApprovalForm) => Promise<void>;
};

const EMAIL_RE = /^\S+@\S+\.\S+$/;

// Builds the initial values from what the candidate page already knows
function buildInitial(c: any, actorName: string): OfferApprovalForm {
  const rounds = [
    ['Resume Review', c.resumeReviewStatus === 'Accepted'],
    ['Screening Round', c.l1Status === 'Selected'],
    ['L1 Technical Round', c.l2Status === 'Selected'],
    ['L2 Manager Round', c.l2ManagerStatus === 'Selected'],
    ['HR Round', c.hrStatus === 'Selected'],
  ].filter(([, ok]) => ok).map(([n]) => n as string);

  const projectName = c.projectName && c.projectName !== '—' ? c.projectName : '';
  // restore if HR reopens the modal later
  const saved = c.offerApproval
    ? { ...(c.offerApproval.form || {}), avpName: c.offerApproval.avp?.name || '', avpEmail: c.offerApproval.avp?.email || '' }
    : {};

  return {
    candidateName:   c.candidateName || '',
    candidateId:     c.id || '',
    totalExperience: c.experience ? `${c.experience} years` : '',
    noticePeriod:    c.noticePeriod || '',
    designation:     c.candidateDesignation || '',
    projectClient:   [projectName, c.clientName].filter(Boolean).join(' / '),
    workLocationMode: c.currentLocation || '',
    employmentType:  '',
    joiningDate:     '',
    currentCtc:      c.currentCtc ? String(c.currentCtc) : '',
    expectedCtc:     c.expectedCtc ? String(c.expectedCtc) : '',
    proposedCtc: '', fixed: '', variable: '', otherBenefits: '',
    backgroundCheck: 'Verified',
    roundsCleared:   rounds.join(', '),
    finalFeedback:   c.hrFeedback || '',
    recruiter:       actorName || '',
    avpName: '', avpEmail: '',
    ...saved,
  };
}

const S = {
  overlay: { position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflowY: 'auto', padding: '24px 12px' } as React.CSSProperties,
  box: { width: '100%', maxWidth: 760, background: 'white', borderRadius: 14, overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,.25)', fontFamily: 'Segoe UI, system-ui' } as React.CSSProperties,
  head: { background: 'linear-gradient(135deg,#0B2A5B,#12337A)', color: 'white', padding: '16px 22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 } as React.CSSProperties,
  body: { padding: '18px 22px 8px' } as React.CSSProperties,
  grid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 22 } as React.CSSProperties,
  h: { fontSize: 13, fontWeight: 700, color: '#111827', margin: '0 0 10px' } as React.CSSProperties,
  lbl: { display: 'block', fontSize: 11, fontWeight: 600, color: '#374151', margin: '8px 0 4px' } as React.CSSProperties,
  inp: { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #E5E7EB', borderRadius: 8, background: 'white', outline: 'none' } as React.CSSProperties,
  err: { color: '#DC2626', fontSize: 11, marginTop: 3 } as React.CSSProperties,
};

export default function OfferApprovalModal({ open, candidate, actorName, onClose, onSubmit }: Props) {
  const initial = useMemo(() => buildInitial(candidate, actorName), [candidate, actorName]);
  const [f, setF] = useState<OfferApprovalForm>(initial);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [submitErr, setSubmitErr] = useState('');

  // Re-seed every time the modal is opened so it always reflects the latest candidate data
  useEffect(() => {
    if (open) { setF(initial); setErrs({}); setSubmitErr(''); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const set = (k: keyof OfferApprovalForm, v: string) => {
    setF(p => ({ ...p, [k]: v }));
    if (errs[k]) setErrs(e => ({ ...e, [k]: '' }));
  };

  const field = (k: keyof OfferApprovalForm, label: string, ph = '', o: { required?: boolean; type?: string; half?: boolean } = {}) => (
    <div>
      <label style={S.lbl}>{label}{o.required && <span style={{ color: '#DC2626' }}> *</span>}</label>
      <input type={o.type || 'text'} value={f[k]} placeholder={ph} onChange={e => set(k, e.target.value)}
        style={{ ...S.inp, borderColor: errs[k] ? '#FCA5A5' : '#E5E7EB' }} />
      {errs[k] && <p style={S.err}>{errs[k]}</p>}
    </div>
  );

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!f.avpName.trim()) e.avpName = 'AVP name is required';
    if (!EMAIL_RE.test(f.avpEmail.trim())) e.avpEmail = 'Enter a valid AVP email';
    setErrs(e);
    if (Object.keys(e).length) return;

    setBusy(true); setSubmitErr('');
    try {
      await onSubmit({ ...f, avpEmail: f.avpEmail.trim(), avpName: f.avpName.trim() });
      onClose();
    } catch (err: any) {
      setSubmitErr(err?.message || 'Could not send the approval request. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const verifiedPill = (txt = 'Verified') => (
    <span style={{ fontSize: 10, fontWeight: 700, color: '#065F46', background: '#D1FAE5', padding: '2px 10px', borderRadius: 999 }}>{txt}</span>
  );

  return (
    <div style={S.overlay} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div style={S.box}>
        <div style={S.head}>
          <div>
            <p style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Offer Approval Request</p>
            <p style={{ margin: '2px 0 0', fontSize: 12, opacity: .85 }}>Complete candidate details and submit for management approval</p>
          </div>
          <span style={{ fontSize: 11, fontWeight: 700, background: '#D1FAE5', color: '#065F46', padding: '3px 10px', borderRadius: 999 }}>Documents Verified</span>
        </div>

        <div style={S.body}>
          <div style={S.grid}>
            {/* LEFT */}
            <div>
              <p style={S.h}>01. Candidate Details</p>
              {field('candidateName', 'Candidate Name', 'Candidate name')}
              {field('totalExperience', 'Total Experience', 'e.g. 5 years')}
              {field('noticePeriod', 'Notice Period', 'e.g. 30 days')}

              <p style={{ ...S.h, marginTop: 22 }}>02. Role & Project Details</p>
              {field('designation', 'Designation', 'Designation')}
              {field('projectClient', 'Project / Client', 'Project / Client')}
              {field('workLocationMode', 'Work Location & Mode', 'Location / Onsite / Hybrid / Remote')}
              <label style={S.lbl}>Employment Type</label>
              <select value={f.employmentType} onChange={e => set('employmentType', e.target.value)} style={S.inp}>
                <option value="">Select type</option>
                <option value="Permanent">Permanent</option>
                <option value="Contract">Contract</option>
              </select>
              <label style={S.lbl}>Proposed Joining Date</label>
              <div style={{ position: 'relative' }}>
                <Calendar className="h-4 w-4" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#9CA3AF', pointerEvents: 'none' }} />
                <input type="date" value={f.joiningDate} min={new Date().toISOString().split('T')[0]} onChange={e => set('joiningDate', e.target.value)} style={{ ...S.inp, paddingLeft: 32 }} />
              </div>
            </div>

            {/* RIGHT */}
            <div>
              <p style={S.h}>03. Salary Details</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {field('currentCtc', 'Current CTC', '₹ Amount')}
                {field('expectedCtc', 'Expected CTC', '₹ Amount')}
                {field('proposedCtc', 'Proposed CTC', '₹ Amount')}
                {field('fixed', 'Fixed', '₹ Amount')}
                {field('variable', 'Variable', '₹ Amount')}
                {field('otherBenefits', 'Other Benefits', 'Optional')}
              </div>

              <p style={{ ...S.h, marginTop: 22 }}>04. Verification Status</p>
              {['Identity', 'Education', 'Employment History'].map(n => (
                <div key={n} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#374151', marginBottom: 8 }}>
                  <span>{n}</span>{verifiedPill()}
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#374151', marginBottom: 8 }}>
                <span>Background Check</span>
                <select value={f.backgroundCheck} onChange={e => set('backgroundCheck', e.target.value)} style={{ ...S.inp, width: 'auto', padding: '3px 8px', fontSize: 11 }}>
                  <option value="Verified">Verified</option>
                  <option value="Not applicable">Not applicable</option>
                </select>
              </div>

              <p style={{ ...S.h, marginTop: 22 }}>05. Interview Summary</p>
              {field('roundsCleared', 'Rounds Cleared', 'Screening, L1, L2, HR')}
              {field('finalFeedback', 'Final Feedback', 'Brief feedback')}
              {field('recruiter', 'Recruiter', 'Recruiter name')}
            </div>
          </div>

          {/* 06 */}
          <div style={{ marginTop: 22, background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 12, padding: '14px 16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <p style={{ ...S.h, margin: 0, color: '#4C1D95' }}>6. Approval Authority Details</p>
              <span style={{ fontSize: 10, fontWeight: 700, color: '#B91C1C', background: '#FEE2E2', padding: '2px 10px', borderRadius: 999 }}>Mandatory</span>
            </div>
            <div style={{ ...S.grid, gap: 16, marginTop: 6 }}>
              <div>
                <p style={{ ...S.h, margin: '8px 0 0', color: '#4C1D95' }}>AVP Details</p>
                {field('avpName', 'AVP Name', 'Enter AVP name', { required: true })}
              </div>
              <div>
                <p style={{ ...S.h, margin: '8px 0 0', color: 'transparent' }}>.</p>
                {field('avpEmail', 'AVP Email', 'Enter AVP email', { required: true, type: 'email' })}
              </div>
            </div>
            <p style={{ fontSize: 11, color: '#6B7280', margin: '10px 0 0' }}>
              The request goes to the AVP first. Once the AVP approves, you’ll be asked to enter the Business Head’s details on the candidate page.
            </p>
          </div>

          {submitErr && <p style={{ ...S.err, fontSize: 12, marginTop: 12 }}>⚠ {submitErr}</p>}
        </div>

        <div style={{ padding: '12px 22px 16px', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10 }}>
          <button type="button" onClick={onClose} disabled={busy}
            style={{ padding: '9px 20px', fontSize: 13, fontWeight: 600, borderRadius: 8, border: '1px solid #E5E7EB', background: 'white', cursor: busy ? 'not-allowed' : 'pointer' }}>Cancel</button>
          <button type="button" onClick={submit} disabled={busy}
            style={{ padding: '9px 20px', fontSize: 13, fontWeight: 700, borderRadius: 8, border: 'none', background: busy ? '#6EE7B7' : '#059669', color: 'white', cursor: busy ? 'not-allowed' : 'pointer' }}>
            {busy ? 'Sending…' : '➤ Submit for Approval'}
          </button>
        </div>
        <p style={{ textAlign: 'center', fontSize: 11, color: '#9CA3AF', margin: '0 0 14px' }}>AVP name and email are mandatory. All other fields are optional.</p>
      </div>
    </div>
  );
}