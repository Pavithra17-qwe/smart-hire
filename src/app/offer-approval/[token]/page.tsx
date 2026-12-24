// src/app/offer-approval/[token]/page.tsx
'use client';
// PUBLIC page (opened from the email). Make sure your auth middleware does NOT protect /offer-approval/*.
import React, { use, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

type Info = {
  candidateName: string; designation: string; approverName: string; approverRole: string;
  myDecision: string | null; overall: string;
  isCandidate?: boolean; ctc?: string; fixed?: string; variable?: string; otherBenefits?: string; // only for the candidate's CTC link
};

export default function OfferApprovalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const search = useSearchParams();
  const [mode, setMode] = useState<'approve' | 'reject'>(search.get('d') === 'reject' ? 'reject' : 'approve');
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ decision: string; overall: string; approver?: string } | null>(null);

  useEffect(() => {
    fetch(`/api/offer-approval/decide?token=${encodeURIComponent(token)}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setInfo(d); })
      .catch(e => setError(e.message || 'This link is invalid.'));
  }, [token]);

  const submit = async () => {
    if (mode === 'reject' && !reason.trim()) { setError('Please provide a reason for rejection.'); return; }
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/offer-approval/decide', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, decision: mode, reason }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Something went wrong.');
      setDone(d);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  const card: React.CSSProperties = { maxWidth: 520, margin: '60px auto', background: 'white', borderRadius: 14, padding: 28, border: '1px solid #E5E7EB', fontFamily: 'Segoe UI, system-ui' };
  const wrap: React.CSSProperties = { minHeight: '100vh', background: '#F5F6FA', padding: 16 };

  if (error && !info) return <div style={wrap}><div style={card}><h2 style={{ margin: 0, color: '#991B1B' }}>⚠ {error}</h2></div></div>;
  if (!info) return <div style={wrap}><div style={card}>Loading…</div></div>;

  if (done) {
    const ok = done.decision === 'Approved';
    return (
      <div style={wrap}><div style={card}>
        <h2 style={{ margin: '0 0 8px', color: ok ? '#059669' : '#DC2626' }}>{ok ? '✓ Approval recorded' : '✕ Rejection recorded'}</h2>
        <p style={{ color: '#374151' }}>
          Thank you, {info.approverName}. Your response{info.isCandidate ? '' : <> for <strong>{info.candidateName}</strong></>} has been saved.{' '}
          {info.isCandidate && (ok ? 'Our HR team will get back to you with the next steps.' : 'Our HR team has been informed.')}
          {!info.isCandidate && done.overall === 'Approved' && 'All approvals are in — HR can now proceed with the offer.'}
          {!info.isCandidate && done.overall === 'Rejected' && 'The candidate has been marked as rejected.'}
          {!info.isCandidate && done.overall === 'Pending' && (done.approver === 'avp'
            ? 'HR will now share the proposed CTC with the candidate.'
            : 'We are waiting for the other approver.')}
        </p>
      </div></div>
    );
  }

  if (info.myDecision || (info.overall && info.overall !== 'Pending')) {
    return (
      <div style={wrap}><div style={card}>
        <h2 style={{ margin: '0 0 8px' }}>No action needed</h2>
        <p style={{ color: '#374151' }}>
          {info.myDecision
            ? `You have already responded (${info.myDecision})${info.isCandidate ? '' : ` for ${info.candidateName}`}.`
            : `This request for ${info.candidateName} has already been ${info.overall.toLowerCase()}.`}
        </p>
      </div></div>
    );
  }

  return (
    <div style={wrap}><div style={card}>
      <p style={{ margin: 0, fontSize: 12, color: '#6B7280' }}>{info.isCandidate ? 'Proposed compensation' : `Offer approval · ${info.approverRole}`}</p>
      <h2 style={{ margin: '4px 0 2px' }}>{info.candidateName}</h2>
      <p style={{ margin: '0 0 18px', color: '#6B7280' }}>{info.designation}</p>

      {info.isCandidate && (
        <div style={{ background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: 10, padding: 12, fontSize: 14, marginBottom: 16 }}>
          <div><strong>Proposed annual CTC:</strong> {info.ctc || '—'}</div>
          <div style={{ marginTop: 6 }}><strong>Fixed:</strong> {info.fixed || '—'}</div>
          <div><strong>Variable:</strong> {info.variable || '—'}</div>
          <div><strong>Other Benefits:</strong> {info.otherBenefits || '—'}</div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {(['approve', 'reject'] as const).map(m => (
          <button key={m} onClick={() => { setMode(m); setError(''); }}
            style={{
              flex: 1, padding: '10px 0', borderRadius: 8, fontWeight: 700, cursor: 'pointer',
              border: `2px solid ${m === 'approve' ? '#059669' : '#DC2626'}`,
              background: mode === m ? (m === 'approve' ? '#059669' : '#DC2626') : 'white',
              color: mode === m ? 'white' : (m === 'approve' ? '#059669' : '#DC2626')
            }}>
            {m === 'approve' ? '✓ Approve' : '✕ Reject'}
          </button>
        ))}
      </div>

      {mode === 'reject' && (
        <>
          <p style={{ fontSize: 12, fontWeight: 600, color: '#374151', margin: '0 0 6px' }}>Reason for rejection <span style={{ color: '#DC2626' }}>*</span></p>
          <textarea value={reason} onChange={e => { setReason(e.target.value); setError(''); }} rows={4}
            placeholder={info.isCandidate ? 'Please tell us why, for example the CTC you are expecting…' : 'Please explain why the offer is being rejected…'}
            style={{ width: '100%', borderRadius: 8, border: '1px solid #E5E7EB', padding: 10, fontSize: 13, boxSizing: 'border-box' }} />
        </>
      )}
      {mode === 'approve' && <p style={{ color: '#374151', fontSize: 13 }}>{info.isCandidate ? 'Confirm that you agree to the proposed CTC. The official offer letter will follow after our internal approval.' : 'Confirm approval to proceed with offer letter generation.'}</p>}

      {error && <p style={{ color: '#DC2626', fontSize: 12 }}>{error}</p>}
      <button onClick={submit} disabled={busy}
        style={{
          marginTop: 14, width: '100%', padding: '12px 0', borderRadius: 8, border: 'none', fontWeight: 700, color: 'white',
          background: mode === 'approve' ? '#059669' : '#DC2626', cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.7 : 1
        }}>
        {busy ? 'Submitting…' : mode === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}
      </button>
    </div></div>
  );
}