'use client';
// PUBLIC page (opened from the offer email). Make sure auth middleware does NOT protect /offer-response/*
import React, { use, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

type Info = { candidateName: string; designation: string; ctc: string; joiningDate: string; deadline: string; blocked: string };

export default function OfferResponsePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const search = useSearchParams();
  const [mode, setMode] = useState<'accept' | 'reject'>(search.get('d') === 'reject' ? 'reject' : 'accept');
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/offer-response/decide?token=${encodeURIComponent(token)}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setInfo(d); })
      .catch(e => setError(e.message || 'This link is invalid.'));
  }, [token]);

  const submit = async () => {
    if (mode === 'reject' && !reason.trim()) { setError('Please provide a reason for rejecting the offer.'); return; }
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/offer-response/decide', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, decision: mode, reason }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Something went wrong.');
      setDone(d.decision);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  const wrap: React.CSSProperties = { minHeight: '100vh', background: '#F5F6FA', padding: 16 };
  const card: React.CSSProperties = { maxWidth: 540, margin: '60px auto', background: 'white', borderRadius: 14, padding: 28, border: '1px solid #E5E7EB', fontFamily: 'Segoe UI, system-ui' };

  if (error && !info) return <div style={wrap}><div style={card}><h2 style={{ margin: 0, color: '#991B1B' }}>⚠ {error}</h2></div></div>;
  if (!info) return <div style={wrap}><div style={card}>Loading…</div></div>;

  if (done) {
    const ok = done === 'Accepted';
    return (
      <div style={wrap}><div style={card}>
        <h2 style={{ margin: '0 0 8px', color: ok ? '#059669' : '#DC2626' }}>{ok ? '🎉 Offer accepted' : 'Offer declined'}</h2>
        <p style={{ color: '#374151' }}>
          {ok
            ? `Thank you, ${info.candidateName}! Your acceptance has been recorded. Our HR team will reach out shortly regarding onboarding formalities.`
            : `Thank you for letting us know, ${info.candidateName}. Your response has been recorded.`}
        </p>
      </div></div>
    );
  }

  if (info.blocked) {
    return <div style={wrap}><div style={card}><h2 style={{ margin: '0 0 8px' }}>No action needed</h2><p style={{ color: '#374151' }}>{info.blocked}</p></div></div>;
  }

  return (
    <div style={wrap}><div style={card}>
      <p style={{ margin: 0, fontSize: 12, color: '#6B7280' }}>Job offer</p>
      <h2 style={{ margin: '4px 0 2px' }}>{info.candidateName}</h2>
      <p style={{ margin: '0 0 14px', color: '#6B7280' }}>{info.designation}</p>
      <div style={{ background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: 10, padding: 12, fontSize: 13, marginBottom: 16 }}>
        <div><strong>Annual CTC:</strong> {info.ctc || '—'}</div>
        <div><strong>Proposed joining date:</strong> {info.joiningDate}</div>
        <div><strong>Respond by:</strong> {info.deadline}</div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {(['accept', 'reject'] as const).map(m => (
          <button key={m} onClick={() => { setMode(m); setError(''); }}
            style={{ flex: 1, padding: '10px 0', borderRadius: 8, fontWeight: 700, cursor: 'pointer',
              border: `2px solid ${m === 'accept' ? '#059669' : '#DC2626'}`,
              background: mode === m ? (m === 'accept' ? '#059669' : '#DC2626') : 'white',
              color: mode === m ? 'white' : (m === 'accept' ? '#059669' : '#DC2626') }}>
            {m === 'accept' ? '✓ Accept Offer' : '✕ Reject Offer'}
          </button>
        ))}
      </div>

      {mode === 'reject' ? (
        <>
          <p style={{ fontSize: 12, fontWeight: 600, margin: '0 0 6px' }}>Reason for rejection <span style={{ color: '#DC2626' }}>*</span></p>
          <textarea value={reason} onChange={e => { setReason(e.target.value); setError(''); }} rows={4}
            placeholder="Please tell us why you are declining this offer…"
            style={{ width: '100%', borderRadius: 8, border: '1px solid #E5E7EB', padding: 10, fontSize: 13, boxSizing: 'border-box' }} />
        </>
      ) : (
        <p style={{ fontSize: 13, color: '#374151' }}>By accepting, you confirm your acceptance of the employment offer and agree to proceed with the onboarding formalities.</p>
      )}

      {error && <p style={{ color: '#DC2626', fontSize: 12 }}>{error}</p>}
      <button onClick={submit} disabled={busy}
        style={{ marginTop: 14, width: '100%', padding: '12px 0', borderRadius: 8, border: 'none', fontWeight: 700, color: 'white',
          background: mode === 'accept' ? '#059669' : '#DC2626', cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.7 : 1 }}>
        {busy ? 'Submitting…' : mode === 'accept' ? 'Confirm Acceptance' : 'Confirm Rejection'}
      </button>
    </div></div>
  );
}