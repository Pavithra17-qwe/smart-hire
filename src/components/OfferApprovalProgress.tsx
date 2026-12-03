'use client';

import React, { useState } from 'react';

/*
 * Shows the sequential offer approval (AVP → Business Head) inside the Offer Stage card
 * while the offer is still locked, and lets HR enter the Business Head once the AVP approves.
 */
const EMAIL_RE = /^\S+@\S+\.\S+$/;

const toMs = (t: any) => (t?.seconds ? t.seconds * 1000 : t?.toMillis ? t.toMillis() : 0);
const fmt = (t: any) => {
  const ms = toMs(t);
  return ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
};

const pill = (label: string, bg: string, color: string) => (
  <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: bg, color, whiteSpace: 'nowrap' }}>{label}</span>
);
const decisionPill = (d: string | null | undefined, waitingLabel: string) =>
  d === 'Approved' ? pill('✓ Approved', '#D1FAE5', '#065F46')
  : d === 'Rejected' ? pill('✕ Rejected', '#FEE2E2', '#991B1B')
  : pill(waitingLabel, '#FEF3C7', '#92400E');

const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #E5E7EB', borderRadius: 8, background: 'white', outline: 'none' };

export default function OfferApprovalProgress({ candidate, role, user }: { candidate: any; role: string | null; user: any }) {
  const oa = candidate?.offerApproval;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  if (!oa) return null;
  const isHR = role === 'hr';
  const avp = oa.avp || {};
  const bh = oa.bh || null;
  const sequential = !!oa.stage;                         // older requests emailed both approvers at once
  const avpApproved = avp.decision === 'Approved';
  const needsBh = oa.status === 'Pending' && avpApproved && !bh?.decision && (!bh?.email || editing);

  const sendBh = async () => {
    if (!name.trim()) { setErr('Business Head name is required.'); return; }
    if (!EMAIL_RE.test(email.trim())) { setErr('Enter a valid Business Head email.'); return; }
    setBusy(true); setErr(''); setMsg('');
    try {
      const idToken = await user?.getIdToken?.();
      const res = await fetch('/api/offer-approval/send-bh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
        body: JSON.stringify({ candidateId: candidate.id, bhName: name.trim(), bhEmail: email.trim(), replyTo: user?.email || '', hrName: user?.displayName || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send the request.');
      setMsg(`Approval request sent to ${name.trim()}.`);
      setEditing(false); setName(''); setEmail('');
    } catch (e: any) {
      setErr(e.message || 'Could not send the request.');
    } finally {
      setBusy(false);
    }
  };

  const row = (step: string, title: string, person: any, status: React.ReactNode, extra?: React.ReactNode) => (
    <div style={{ display: 'flex', gap: 12, padding: '12px 14px', borderTop: '1px solid #F3F4F6' }}>
      <div style={{ width: 26, height: 26, borderRadius: '50%', background: '#EEF2FF', color: '#4338CA', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{step}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#111827' }}>{title}</p>
          {status}
        </div>
        {person?.email && <p style={{ margin: '2px 0 0', fontSize: 12, color: '#374151' }}>{person.name} · {person.email}</p>}
        {person?.decidedAt && <p style={{ margin: '2px 0 0', fontSize: 11, color: '#6B7280' }}>Responded {fmt(person.decidedAt)}</p>}
        {person?.decision === 'Rejected' && person.reason && <p style={{ margin: '6px 0 0', fontSize: 12, color: '#991B1B' }}>Reason: {person.reason}</p>}
        {extra}
      </div>
    </div>
  );

  return (
    <div style={{ border: '1.5px solid #E5E7EB', borderRadius: 12, background: 'white', overflow: 'hidden' }}>
      <div style={{ padding: '12px 14px', background: '#F8FAFC', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: '#0B2A5B' }}>🧾 Offer Approval</p>
        {oa.status === 'Approved' ? pill('Approved', '#D1FAE5', '#065F46')
          : oa.status === 'Rejected' ? pill('Rejected', '#FEE2E2', '#991B1B')
          : pill(!avpApproved ? 'Awaiting AVP' : bh?.email ? 'Awaiting Business Head' : 'Business Head details needed', '#FEF3C7', '#92400E')}
      </div>

      {row('1', 'AVP Approval', avp, decisionPill(avp.decision, 'Awaiting response'),
        oa.sentAt ? <p style={{ margin: '2px 0 0', fontSize: 11, color: '#6B7280' }}>Requested {fmt(oa.sentAt)}</p> : null)}

      {row('2', 'Business Head Approval', bh,
        bh?.email ? decisionPill(bh.decision, 'Awaiting response')
          : avp.decision === 'Rejected' ? pill('Not required', '#F3F4F6', '#6B7280')
          : avpApproved ? pill('Details needed', '#FEF3C7', '#92400E')
          : pill(sequential ? 'After AVP approves' : 'Awaiting', '#F3F4F6', '#6B7280'),
        <>
          {bh?.sentAt && <p style={{ margin: '2px 0 0', fontSize: 11, color: '#6B7280' }}>Requested {fmt(bh.sentAt)}{bh.sentByName ? ` by ${bh.sentByName}` : ''}</p>}

          {/* HR: enter (or correct) the Business Head once the AVP has approved */}
          {isHR && needsBh && (
            <div style={{ marginTop: 10, background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 10, padding: 12 }}>
              <p style={{ margin: '0 0 8px', fontSize: 12, color: '#4C1D95', fontWeight: 600 }}>
                {bh?.email ? 'Change the Business Head and resend (the previous link will stop working):' : 'The AVP has approved. Enter the Business Head to request final approval:'}
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input style={inp} placeholder="Business Head name" value={name} onChange={e => { setName(e.target.value); setErr(''); }} />
                <input style={inp} type="email" placeholder="Business Head email" value={email} onChange={e => { setEmail(e.target.value); setErr(''); }} />
              </div>
              {err && <p style={{ color: '#DC2626', fontSize: 12, margin: '6px 0 0' }}>⚠ {err}</p>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                {editing && <button type="button" onClick={() => { setEditing(false); setErr(''); }} disabled={busy}
                  style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, borderRadius: 8, border: '1px solid #E5E7EB', background: 'white', cursor: 'pointer' }}>Cancel</button>}
                <button type="button" onClick={sendBh} disabled={busy}
                  style={{ padding: '7px 16px', fontSize: 12, fontWeight: 700, borderRadius: 8, border: 'none', background: busy ? '#A78BFA' : '#7C3AED', color: 'white', cursor: busy ? 'not-allowed' : 'pointer' }}>
                  {busy ? 'Sending…' : '➤ Send to Business Head'}
                </button>
              </div>
            </div>
          )}

          {/* HR: correct the email / resend while the Business Head hasn't responded */}
          {isHR && oa.status === 'Pending' && avpApproved && bh?.email && !bh.decision && !editing && (
            <button type="button" onClick={() => { setEditing(true); setName(bh.name || ''); setEmail(bh.email || ''); setMsg(''); }}
              style={{ marginTop: 8, padding: 0, background: 'none', border: 'none', color: '#6D28D9', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              ✎ Change Business Head / Resend
            </button>
          )}
          {!isHR && avpApproved && !bh?.email && oa.status === 'Pending' && (
            <p style={{ margin: '6px 0 0', fontSize: 12, color: '#6B7280' }}>Waiting for HR to enter the Business Head details.</p>
          )}
        </>,
      )}

      {msg && <p style={{ margin: 0, padding: '10px 14px', borderTop: '1px solid #F3F4F6', fontSize: 12, color: '#065F46', background: '#F0FDF4' }}>✓ {msg}</p>}
      {oa.status === 'Approved' && <p style={{ margin: 0, padding: '10px 14px', borderTop: '1px solid #F3F4F6', fontSize: 12, color: '#065F46' }}>Both approvals received — the offer can now be released.</p>}
    </div>
  );
}
