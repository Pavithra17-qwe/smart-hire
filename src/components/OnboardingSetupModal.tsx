'use client';

import React, { useEffect, useState } from 'react';
import {
  Rocket, X, User, Briefcase, Building2, Laptop, Users, Mail, Info, Send, Loader2, AlertCircle,
  Plus, Trash2, UserCheck,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import type { Candidate } from '@/types/candidate';

export type OnboardingSetupForm = {
  candidateName: string;
  candidateEmail: string;
  candidatePhone: string;
  designation: string;
  projectClient: string;
  reportingManager: string;   // shown in the email's "Reporting Manager" line
  workLocation: string;
  workMode: string;
  joiningDate: string;        // yyyy-mm-dd (entered by HR in this form)
  itName: string;            // no longer entered; always 'IT Team' (kept for the existing API)
  itEmail: string;            // all IT emails, comma-separated (kept for the existing API)
  itEmails: string[];         // all IT emails as a list
  hrName: string;
  hrEmail: string;            // all HR emails, comma-separated
  hrEmails: string[];         // all HR emails as a list
  supportEmail: string;       // all support emails, comma-separated
  supportEmails: string[];    // all support emails as a list
  managerName: string;        // optional
  managerEmail: string;       // optional
};

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const ACCENT = '#4F46E5';
const SOFT = '#EEF0FF';
const BORDER = '#E0E3F5';

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const initials = (name: string) =>
  (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join('') || '?';

const lbl: React.CSSProperties = { fontSize: '12px', fontWeight: 600, color: '#1F2937', margin: '0 0 5px' };
const inputStyle: React.CSSProperties = { background: 'white', borderRadius: '8px' };

const Field: React.FC<{
  label: string; required?: boolean; value: string; placeholder: string; icon?: boolean;
  onChange: (v: string) => void; type?: string; min?: string;
}> = ({ label, required, value, placeholder, icon, onChange, type = 'text', min }) => (
  <div style={{ marginBottom: '12px' }}>
    <p style={lbl}>{label} {required && <span style={{ color: '#DC2626' }}>*</span>}</p>
    <div style={{ position: 'relative' }}>
      {icon && <Mail className="h-4 w-4" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#6B7280', pointerEvents: 'none' }} />}
      <Input
        type={type}
        value={value}
        min={min}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        className={icon ? 'pl-9' : ''}
        style={inputStyle}
      />
    </div>
  </div>
);

// List of email inputs with "+ Add another email" and a delete icon per extra row
const EmailList: React.FC<{
  label: string; values: string[]; placeholder: string; disabled?: boolean;
  onChange: (values: string[]) => void;
}> = ({ label, values, placeholder, disabled, onChange }) => (
  <div style={{ marginBottom: '12px' }}>
    <p style={lbl}>{label}{values.length > 1 ? 's' : ''} <span style={{ color: '#DC2626' }}>*</span></p>
    {values.map((val, i) => (
      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Mail className="h-4 w-4" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#6B7280', pointerEvents: 'none' }} />
          <Input
            type="email"
            value={val}
            placeholder={i === 0 ? placeholder : 'Another email'}
            onChange={e => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
            className="pl-9"
            style={inputStyle}
          />
        </div>
        {values.length > 1 && (
          <button type="button" onClick={() => onChange(values.filter((_, j) => j !== i))} aria-label="Remove email" disabled={disabled}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', display: 'flex' }}>
            <Trash2 className="h-4 w-4" style={{ color: '#DC2626' }} />
          </button>
        )}
      </div>
    ))}
    <button type="button" onClick={() => onChange([...values, ''])} disabled={disabled}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'none', border: 'none', color: ACCENT, fontSize: '12px', fontWeight: 600, cursor: 'pointer', padding: '2px 0' }}>
      <Plus className="h-4 w-4" /> Add another email
    </button>
  </div>
);

// Trims, drops blanks, and returns an error message for the first problem found
const checkEmails = (values: string[], what: string): { list: string[]; error?: string } => {
  const list = values.map(e => e.trim()).filter(Boolean);
  if (!list.length) return { list, error: `At least one ${what} email is required.` };
  const bad = list.find(e => !EMAIL_RE.test(e));
  if (bad) return { list, error: `"${bad}" is not a valid ${what} email.` };
  if (new Set(list.map(e => e.toLowerCase())).size !== list.length) return { list, error: `${what[0].toUpperCase()}${what.slice(1)} emails must not repeat.` };
  return { list };
};

const OnboardingSetupModal: React.FC<{
  open: boolean;
  candidate: Candidate;
  onClose: () => void;
  onSubmit: (form: OnboardingSetupForm) => Promise<void>;
}> = ({ open, candidate, onClose, onSubmit }) => {
  const c: any = candidate;
  const od = c.offerDetails || {};

  const [itEmails, setItEmails]           = useState<string[]>(['']);
  const [hrName, setHrName]               = useState('');
  const [hrEmails, setHrEmails]           = useState<string[]>(['']);
  const [supportEmails, setSupportEmails] = useState<string[]>(['']);
  const [joiningDate, setJoiningDate]   = useState('');
  const [managerName, setManagerName]   = useState('');
  const [managerEmail, setManagerEmail] = useState('');
  const [err, setErr]                   = useState('');
  const [sending, setSending]           = useState(false);

  // Reset every time the modal opens; pre-fill the (optional) manager name from the offer
  useEffect(() => {
    if (!open) return;
    setItEmails(['']);
    setHrName(''); setHrEmails(['']); setSupportEmails(['']);
    setJoiningDate('');
    setManagerName(od.reportingManager || '');
    setManagerEmail('');
    setErr(''); setSending(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const name        = c.candidateName || '';
  const email       = c.candidateEmail || '';
  const phone       = c.phoneNumber || c.candidatePhone || c.phone || '';
  const designation = od.designation || c.candidateDesignation || '';
  const project     = c.projectName && c.projectName !== '—' ? c.projectName : '';
  const minDate     = todayISO();

  const handleSend = async () => {
    if (!hrName.trim())                         { setErr('HR name is required.'); return; }
    const hr = checkEmails(hrEmails, 'HR');
    if (hr.error)                               { setErr(hr.error); return; }
    const support = checkEmails(supportEmails, 'support');
    if (support.error)                          { setErr(support.error); return; }
    const it = checkEmails(itEmails, 'IT team');
    if (it.error)                               { setErr(it.error); return; }
    if (!joiningDate)                           { setErr('Joining date is required.'); return; }
    if (joiningDate < minDate)                  { setErr('Joining date cannot be in the past.'); return; }
    if (managerEmail.trim() && !EMAIL_RE.test(managerEmail.trim())) { setErr('Enter a valid reporting manager email, or leave it empty.'); return; }

    setErr('');
    setSending(true);
    try {
      await onSubmit({
        candidateName: name,
        candidateEmail: email,
        candidatePhone: phone,
        designation,
        projectClient: project,
        reportingManager: managerName.trim() || od.reportingManager || '',
        workLocation: od.workLocation || '',
        workMode: od.workMode || '',
        joiningDate,
        itName: 'IT Team',
        itEmail: it.list.join(','),
        itEmails: it.list,
        hrName: hrName.trim(),
        hrEmail: hr.list.join(','),
        hrEmails: hr.list,
        supportEmail: support.list.join(','),
        supportEmails: support.list,
        managerName: managerName.trim(),
        managerEmail: managerEmail.trim(),
      });
      onClose();
    } catch (e: any) {
      setErr(e?.message || 'Could not send the onboarding setup email.');
    } finally {
      setSending(false);
    }
  };

  const sectionHeader = (icon: React.ReactNode, title: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '11px 16px', background: SOFT, borderBottom: `1px solid ${BORDER}`, color: '#1E1B4B', fontWeight: 700, fontSize: '14px' }}>
      <span style={{ color: ACCENT, display: 'flex' }}>{icon}</span>{title}
    </div>
  );

  const infoCell = (icon: React.ReactNode, label: string, value: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 150px', minWidth: 0 }}>
      <span style={{ color: ACCENT, display: 'flex', flexShrink: 0 }}>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <p style={{ fontSize: '12px', fontWeight: 600, color: '#1F2937', margin: 0 }}>{label}</p>
        <p style={{ fontSize: '13px', color: '#374151', margin: 0, wordBreak: 'break-word' }}>{value || '—'}</p>
      </div>
    </div>
  );

  return (
    <div
      onClick={() => { if (!sending) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', overflowY: 'auto' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '760px', padding: '22px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)', maxHeight: '95vh', overflowY: 'auto' }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ width: '52px', height: '52px', borderRadius: '50%', background: ACCENT, color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Rocket className="h-6 w-6" />
            </div>
            <div>
              <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#1E1B4B', margin: 0 }}>Onboarding Setup</h2>
              <p style={{ fontSize: '13px', color: ACCENT, margin: '2px 0 0' }}>Add IT, HR and Reporting Manager details to send onboarding setup email.</p>
            </div>
          </div>
          <button onClick={onClose} disabled={sending} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#4B5563' }}>
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Candidate details */}
        <div style={{ border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden', marginBottom: '14px' }}>
          {sectionHeader(<User className="h-4 w-4" />, 'Candidate Details')}
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', padding: '14px 16px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: SOFT, color: ACCENT, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, flexShrink: 0 }}>
                {initials(name)}
              </div>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: '15px', fontWeight: 700, color: '#111827', margin: 0 }}>{name || '—'}</p>
                <p style={{ fontSize: '12px', color: '#6B7280', margin: 0, wordBreak: 'break-all' }}>{email || '—'}</p>
              </div>
            </div>
            {infoCell(<Briefcase className="h-4 w-4" />, 'Designation', designation)}
            {infoCell(<Building2 className="h-4 w-4" />, 'Project / Client', project)}
          </div>
        </div>

        {/* Joining + HR details */}
        <div style={{ border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden', marginBottom: '14px' }}>
          {sectionHeader(<UserCheck className="h-4 w-4" />, 'Joining & HR Details')}
          <div style={{ padding: '14px 16px 4px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', columnGap: '14px', alignItems: 'start' }}>
            <Field label="Joining Date" required type="date" min={minDate} value={joiningDate} placeholder="" onChange={v => { setJoiningDate(v); setErr(''); }} />
            <Field label="HR Name" required value={hrName} placeholder="e.g. Priya Menon" onChange={v => { setHrName(v); setErr(''); }} />
            <EmailList label="HR Email" values={hrEmails} placeholder="e.g. hr@company.com" disabled={sending} onChange={v => { setHrEmails(v); setErr(''); }} />
            <EmailList label="Support Email" values={supportEmails} placeholder="e.g. support@company.com" disabled={sending} onChange={v => { setSupportEmails(v); setErr(''); }} />
          </div>
        </div>

        {/* IT + Manager */}
        <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <div style={{ flex: '1 1 300px', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
            {sectionHeader(<Laptop className="h-4 w-4" />, 'IT Team Details')}
            <div style={{ padding: '14px 16px 4px' }}>
              <EmailList label="IT Team Email" values={itEmails} placeholder="e.g. it.team@company.com" disabled={sending} onChange={v => { setItEmails(v); setErr(''); }} />
            </div>
          </div>

          <div style={{ flex: '1 1 300px', border: `1px solid ${BORDER}`, borderRadius: '10px', overflow: 'hidden' }}>
            {sectionHeader(<Users className="h-4 w-4" />, 'Reporting Manager Details ')}
            <div style={{ padding: '14px 16px 4px' }}>
              <Field label="Reporting Manager Name" value={managerName} placeholder="e.g. Sneha Kapoor" onChange={v => { setManagerName(v); setErr(''); }} />
              <Field label="Reporting Manager Email" icon type="email" value={managerEmail} placeholder="e.g. manager@company.com" onChange={v => { setManagerEmail(v); setErr(''); }} />
            </div>
          </div>
        </div>

        {/* Next steps */}
        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', background: SOFT, border: `1px solid ${BORDER}`, borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
          <span style={{ width: '24px', height: '24px', borderRadius: '50%', background: ACCENT, color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Info className="h-4 w-4" />
          </span>
          <div>
            <p style={{ fontSize: '13px', fontWeight: 700, color: '#312E81', margin: '0 0 2px' }}>Next Steps</p>
            <p style={{ fontSize: '12px', color: '#4B5563', margin: 0, lineHeight: 1.5 }}>
              Once you add the details, an onboarding setup email will be sent to the IT team{managerEmail.trim() ? ' and the Reporting Manager' : ' (and the Reporting Manager, if an email is added)'} to complete the necessary arrangements. The Onboarding stage unlocks after sending.
            </p>
          </div>
        </div>

        {err && (
          <p style={{ color: '#DC2626', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', margin: '0 0 10px' }}>
            <AlertCircle className="h-3 w-3" />{err}
          </p>
        )}

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button variant="outline" onClick={onClose} disabled={sending} style={{ borderColor: ACCENT, color: ACCENT, fontWeight: 600 }}>
            <X className="h-4 w-4 mr-1" /> Cancel
          </Button>
          <Button onClick={handleSend} disabled={sending} style={{ background: ACCENT, color: 'white', fontWeight: 700 }}>
            {sending
              ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Sending…</>
              : <><Send className="h-4 w-4 mr-2" /> Send Onboarding Setup</>}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default OnboardingSetupModal;