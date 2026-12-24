// src/components/OfferApprovalProgress.tsx
'use client';
// Offer approval timeline shown in the Offer Stage card: AVP → Candidate (proposed CTC, with optional negotiation back to the AVP) → Business Head.
import React, { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import OfferApprovalModal, { type OfferApprovalForm } from '@/components/OfferApprovalModal';
import CandidateCtcResponse from '@/components/CandidateCtcResponse';
import { formatLpa, parseLpa, splitError } from '@/lib/offerCtc';

type Tone = 'wait' | 'idle' | 'ok' | 'bad';
const TONES: Record<Tone, { bg: string; color: string }> = {
  wait: { bg: '#FEF3C7', color: '#92400E' },
  idle: { bg: '#F3F4F6', color: '#6B7280' },
  ok: { bg: '#D1FAE5', color: '#065F46' },
  bad: { bg: '#FEE2E2', color: '#991B1B' },
};
const Pill: React.FC<{ tone: Tone; children: React.ReactNode }> = ({ tone, children }) => (
  <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '999px', background: TONES[tone].bg, color: TONES[tone].color, whiteSpace: 'nowrap', alignSelf: 'flex-start' }}>{children}</span>
);

const toMs = (t: any) => (t?.seconds ? t.seconds * 1000 : t?.toMillis ? t.toMillis() : 0);
const fmt = (t: any) => (toMs(t) ? new Date(toMs(t)).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

const small: React.CSSProperties = { fontSize: '11px', color: '#6B7280', margin: '2px 0 0' };
const label: React.CSSProperties = { fontSize: '12px', fontWeight: 600, color: '#6B7280', margin: '0 0 4px' };
const panel: React.CSSProperties = { marginTop: '10px', background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: '10px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' };
const primary: React.CSSProperties = { background: '#7C3AED', color: 'white', fontWeight: 'bold' };
const linkBtn: React.CSSProperties = { background: 'none', border: 'none', padding: 0, marginTop: '6px', fontSize: '12px', fontWeight: 600, color: '#6D28D9', cursor: 'pointer' };

const Step: React.FC<{ n: number; title: string; pill: React.ReactNode; last?: boolean; children?: React.ReactNode }> = ({ n, title, pill, last, children }) => (
  <div style={{ display: 'flex', gap: '12px', padding: '12px 14px', borderBottom: last ? 'none' : '1px solid #F3F4F6' }}>
    <span style={{ width: '24px', height: '24px', borderRadius: '50%', background: '#EEF2FF', color: '#4338CA', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{n}</span>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
        <p style={{ fontSize: '13px', fontWeight: 700, color: '#111827', margin: 0 }}>{title}</p>
        {pill}
      </div>
      {children}
    </div>
  </div>
);

const Reason: React.FC<{ who: any }> = ({ who }) =>
  who?.decision === 'Rejected' && who.reason ? (
    <p style={{ fontSize: '12px', color: '#991B1B', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '8px 10px', margin: '8px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      <strong>Reason:</strong> {who.reason}
    </p>
  ) : null;

const Dates: React.FC<{ sent?: any; who: any }> = ({ sent, who }) => (
  <p style={small}>
    {fmt(sent) && `Requested ${fmt(sent)}`}
    {fmt(who?.decidedAt) && ` • ${who.decision} ${fmt(who.decidedAt)}`}
  </p>
);

const OfferApprovalProgress: React.FC<{ candidate: any; role: string | null; user: any }> = ({ candidate, role, user }) => {
  const oa = candidate?.offerApproval;
  const [avpModalOpen, setAvpModalOpen] = useState(false);
  const [ctcOpen, setCtcOpen] = useState(false);
  const [bhOpen, setBhOpen] = useState(false);
  const [ctc, setCtc] = useState('');
  const [split, setSplit] = useState({ fixed: '', variable: '', otherBenefits: '' });
  const [bhName, setBhName] = useState('');
  const [bhEmail, setBhEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // A new CTC round starts from the currently approved CTC, not from what was typed last time
  const startCtc = parseLpa(oa?.approvedCtc || oa?.form?.avpApprovedCtc || oa?.form?.proposedCtc);
  const noOfferSent = !oa?.candidate;
  useEffect(() => {
    if (noOfferSent) {
      setCtc(startCtc === null ? '' : String(startCtc)); setCtcOpen(false); setErr('');
      // The split from the AVP request only fits while the CTC is unchanged
      const f = oa?.form || {};
      const same = startCtc !== null && parseLpa(f.proposedCtc) === startCtc;
      setSplit({ fixed: same ? f.fixed || '' : '', variable: same ? f.variable || '' : '', otherBenefits: f.otherBenefits || '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noOfferSent, startCtc, oa?.stage]);

  if (!oa?.status) return null;

  const isHR = role === 'hr';
  const { avp, candidate: cand, bh } = oa;
  const avpOk = avp?.decision === 'Approved';
  const candOk = cand?.decision === 'Approved';
  // Requests sent to the Business Head before the candidate step existed skip step 2
  const skippedCandidate = !cand && !!bh?.email;
  const rawApproved = String(oa.approvedCtc || oa.form?.avpApprovedCtc || oa.form?.proposedCtc || '');
  const avpCtc = parseLpa(rawApproved); // CTC currently approved by the AVP
  const approvedCtc = avpCtc === null ? rawApproved : formatLpa(avpCtc);
  // Negotiation details are for HR and admin only
  const negotiation = isHR || role === 'admin' ? (candidate.ctcNegotiations || []).slice(-1)[0] : null;
  const negotiating = oa.stage === 'negotiation';

  const post = async (url: string, body: any) => {
    const idToken = await user?.getIdToken?.();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
      body: JSON.stringify({ candidateId: candidate.id, replyTo: user?.email || '', hrName: user?.displayName || '', ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  };

  // The modal shows its own error when this throws
  const resendToAvp = async (form: OfferApprovalForm) => {
    await post('/api/offer-approval/send', { form });
    setAvpModalOpen(false);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr('');
    try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const openCtc = () => {
    const start = parseLpa(cand?.proposedCtc) ?? avpCtc;
    setCtc(start === null ? '' : String(start)); setErr(''); setCtcOpen(true);
    setSplit({ fixed: cand?.fixed || '', variable: cand?.variable || '', otherBenefits: cand?.otherBenefits || '' });
  };
  const sendCtc = () => {
    if (parseLpa(ctc) === null) { setErr('Enter a valid proposed CTC in LPA, e.g. 12.5.'); return; }
    if (aboveAvp) return; // needs a negotiation with the AVP first
    const badSplit = splitError(ctc, split.fixed, split.variable);
    if (badSplit) { setErr(badSplit); return; }
    setCtcOpen(true); // keep the form (and any error) visible if the email fails
    run(async () => { await post('/api/offer-approval/send-candidate', { proposedCtc: ctc, ...split }); setCtcOpen(false); });
  };

  const openBh = () => { setBhName(bh?.name || ''); setBhEmail(bh?.email || ''); setErr(''); setBhOpen(true); };
  const sendBh = () => {
    if (!bhName.trim() || !/^\S+@\S+\.\S+$/.test(bhEmail.trim())) { setErr('Business Head name and a valid email are required.'); return; }
    setBhOpen(true);
    run(async () => { await post('/api/offer-approval/send-bh', { bhName: bhName.trim(), bhEmail: bhEmail.trim() }); setBhOpen(false); });
  };

  const decided = (who: any) => who.decision === 'Approved' ? <Pill tone="ok">✓ Approved</Pill> : <Pill tone="bad">✕ Rejected</Pill>;
  const avpPill = avp?.decision ? decided(avp) : <Pill tone="wait">Awaiting response</Pill>;
  const candPill = negotiating ? <Pill tone="wait">Negotiation in progress</Pill>
    : skippedCandidate ? <Pill tone="idle">Not required</Pill>
      : cand?.decision === 'Rejected' ? <Pill tone="bad">✕ Offer Declined</Pill>
        : cand?.decision ? <Pill tone="ok">✓ Accepted</Pill>
          : cand ? <Pill tone="wait">Awaiting response</Pill>
            : avpOk ? <Pill tone="wait">Enter proposed CTC</Pill>
              : <Pill tone="idle">After AVP approves</Pill>;
  const bhPill = bh?.decision ? decided(bh)
    : bh?.email ? <Pill tone="wait">Awaiting response</Pill>
      : candOk ? <Pill tone="wait">Enter details</Pill>
        : <Pill tone="idle">After candidate approves</Pill>;

  const overall: [Tone, string] =
    oa.status === 'Approved' ? ['ok', 'Approved']
      : oa.status === 'Rejected' ? ['bad', cand?.decision === 'Rejected' ? 'Offer Declined' : `Rejected by ${avp?.decision === 'Rejected' ? 'AVP' : 'Business Head'}`]
        : !avpOk ? ['wait', 'Awaiting AVP']
          : negotiating ? ['wait', 'Negotiation: Awaiting AVP']
            : bh?.email || candOk ? ['wait', 'Awaiting Business Head']
              : cand ? ['wait', 'Awaiting Candidate'] : ['wait', 'Proposed CTC needed'];

  const enteredCtc = parseLpa(ctc);
  const aboveAvp = enteredCtc !== null && avpCtc !== null && enteredCtc > avpCtc;
  const showCtcForm = isHR && avpOk && !negotiating && !candOk && !bh?.email && (ctcOpen || !cand);
  const showBhForm = isHR && (candOk || skippedCandidate) && oa.status === 'Pending' && !bh?.decision && (bhOpen || !bh?.email);
  const errLine = err ? <p style={{ color: '#DC2626', fontSize: '12px', margin: 0 }}>{err}</p> : null;

  return (
    <div style={{ border: '1.5px solid #E5E7EB', borderRadius: '12px', overflow: 'hidden', background: 'white' }}>
      <div style={{ padding: '12px 14px', background: '#F9FAFB', borderBottom: '1px solid #E5E7EB', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '13px', fontWeight: 700, color: '#1E1B4B' }}>🧾 Offer Approval</span>
        <Pill tone={overall[0]}>{overall[1]}</Pill>
      </div>

      {/* ── 1. AVP ── */}
      <Step n={1} title="AVP Approval" pill={avpPill}>
        <p style={{ ...small, color: '#374151' }}>{avp?.name} · {avp?.email}</p>
        <Dates sent={oa.sentAt} who={avp} />
        <Reason who={avp} />
        {isHR && avp?.decision === 'Rejected' && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
            <Button onClick={() => setAvpModalOpen(true)} style={primary}>🔄 Resend</Button>
          </div>
        )}
        {isHR && !avp?.decision && (
          <button type="button" onClick={() => setAvpModalOpen(true)} style={linkBtn}>Edit or resend request</button>
        )}
      </Step>

      {/* ── 2. Candidate ── */}
      <Step n={2} title="Candidate Confirmation" pill={candPill}>
        {negotiation && !candOk && (
          <div style={{ marginTop: '10px', border: '1px solid #DDD6FE', borderRadius: '10px', padding: '12px', background: '#F8F7FF' }}>
            <p style={{ fontSize: '12px', fontWeight: 700, color: '#4C1D95', margin: '0 0 8px' }}>
              CTC Negotiation · Cycle {negotiation.cycle} · {negotiation.avpDecision || 'Awaiting AVP'}
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
              {([['Original CTC', negotiation.originalApprovedCtc], ['Candidate expected', negotiation.candidateExpectedCtc],
              ['Approved now', negotiation.finalApprovedCtc || negotiation.previousApprovedCtc]] as [string, string][]).map(([k, val]) => (
                <div key={k}><p style={{ ...small, margin: 0 }}>{k}</p><p style={{ fontSize: '14px', fontWeight: 700, color: '#111827', margin: 0 }}>{val}</p></div>
              ))}
            </div>
            {negotiation.avpComments && <p style={{ fontSize: '12px', color: '#374151', margin: '8px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}><strong>AVP comments:</strong> {negotiation.avpComments}</p>}
            <p style={{ ...small, marginTop: '6px' }}>
              Requested {fmt(negotiation.requestedAt)}{negotiation.decidedAt ? ` • Decided ${fmt(negotiation.decidedAt)}` : ''}
            </p>
            {isHR && negotiating && (
              <>
                <button type="button" disabled={busy} style={linkBtn}
                  onClick={() => run(() => post('/api/offer-approval/negotiate', { resend: true }))}>{busy ? 'Sending…' : 'Resend to AVP'}</button>
                {err && <p role="alert" style={{ color: '#DC2626', fontSize: '12px', margin: '4px 0 0' }}>{err}</p>}
              </>
            )}
          </div>
        )}
        {cand && (
          <>
            <p style={{ ...small, color: '#374151' }}>{cand.name} · {cand.email}</p>
            <p style={{ ...small, color: '#374151', wordBreak: 'break-word' }}>
              Proposed CTC: <strong>{cand.proposedCtc}</strong> | Fixed: <strong>{cand.fixed || '—'}</strong> | Variable: <strong>{cand.variable || '—'}</strong> | Other Benefits: <strong>{cand.otherBenefits || '—'}</strong>
            </p>
            <Dates sent={cand.sentAt} who={cand} />
            {cand.recordedByName && <p style={small}>Response recorded by {cand.recordedByName} (HR)</p>}
            <Reason who={cand} />
          </>
        )}
        {showCtcForm && (
          <div style={panel}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px' }}>
              <div>
                <p style={label}>Proposed CTC (LPA) <span style={{ color: '#DC2626' }}>*</span></p>
                <Input
                  value={ctc}
                  onChange={e => { setCtc(e.target.value); setErr(''); }}
                  placeholder={avpCtc !== null ? `AVP approved ${avpCtc} LPA` : 'e.g. 12.5'}
                  inputMode="decimal"
                  aria-label="Proposed CTC in LPA"
                  style={{ background: 'white', borderRadius: '8px' }}
                />
                {avpCtc !== null && <p style={small}>AVP approved: {avpCtc} LPA</p>}
              </div>
              {([['fixed', 'Fixed (LPA)', 'e.g. 10'], ['variable', 'Variable (LPA)', 'e.g. 2'], ['otherBenefits', 'Other Benefits', 'Optional']] as const).map(([k, title, ph]) => (
                <div key={k}>
                  <p style={label}>{title}</p>
                  <Input value={split[k]} onChange={e => { setSplit(s => ({ ...s, [k]: e.target.value })); setErr(''); }}
                    placeholder={ph} aria-label={title} style={{ background: 'white', borderRadius: '8px' }} />
                </div>
              ))}
            </div>
            {aboveAvp && (
              <p style={{ fontSize: '12px', color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', padding: '8px 10px', margin: 0 }}>
                ⚠ This is higher than the approved CTC. Use Request for Negotiation to ask the AVP first.
              </p>
            )}
            {errLine}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              {cand && <Button variant="outline" onClick={() => { setCtcOpen(false); setErr(''); }} disabled={busy}>Cancel</Button>}
              <Button onClick={sendCtc} disabled={busy || aboveAvp} style={{ ...primary, opacity: aboveAvp ? 0.5 : 1 }}>{busy ? '⏳ Sending…' : cand ? '🔄 Resend to Candidate' : '📨 Send to Candidate'}</Button>
            </div>
          </div>
        )}
        {isHR && !showCtcForm && cand?.decision === 'Rejected' && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
            <Button onClick={openCtc} style={primary}>🔄 Resend</Button>
          </div>
        )}
        {isHR && !showCtcForm && cand && !cand.decision && (
          <button type="button" onClick={openCtc} style={linkBtn}>Edit CTC or resend</button>
        )}
        {isHR && avpOk && !negotiating && !candOk && !bh?.email && (
          <CandidateCtcResponse
            key={`${negotiation?.cycle || 0}-${cand?.decision || ''}`}
            candidate={candidate}
            approvedCtc={approvedCtc}
            offeredCtc={cand?.proposedCtc || approvedCtc}
            declined={cand?.decision === 'Rejected'}
            post={post}
          />
        )}
      </Step>

      {/* ── 3. Business Head ── */}
      <Step n={3} title="Business Head Approval" pill={bhPill} last>
        {bh?.email && (
          <>
            <p style={{ ...small, color: '#374151' }}>{bh.name} · {bh.email}</p>
            <Dates sent={bh.sentAt} who={bh} />
            <Reason who={bh} />
          </>
        )}
        {showBhForm && (
          <div style={panel}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <p style={label}>Name <span style={{ color: '#DC2626' }}>*</span></p>
                <Input value={bhName} onChange={e => { setBhName(e.target.value); setErr(''); }} aria-label="Business Head name" style={{ background: 'white', borderRadius: '8px' }} />
              </div>
              <div>
                <p style={label}>Email <span style={{ color: '#DC2626' }}>*</span></p>
                <Input type="email" value={bhEmail} onChange={e => { setBhEmail(e.target.value); setErr(''); }} aria-label="Business Head email" style={{ background: 'white', borderRadius: '8px' }} />
              </div>
            </div>
            {errLine}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              {bh?.email && <Button variant="outline" onClick={() => { setBhOpen(false); setErr(''); }} disabled={busy}>Cancel</Button>}
              <Button onClick={sendBh} disabled={busy} style={primary}>{busy ? '⏳ Sending…' : '📨 Send to Business Head'}</Button>
            </div>
          </div>
        )}
        {isHR && !showBhForm && oa.status === 'Pending' && bh?.email && !bh.decision && (
          <button type="button" onClick={openBh} style={linkBtn}>Edit or resend request</button>
        )}
      </Step>

      {/* Same Offer Approval Request form as "Verify & Move to Offer" */}
      {avpModalOpen && (
        <OfferApprovalModal
          open={avpModalOpen}
          candidate={candidate}
          actorName={user?.displayName || user?.email || ''}
          onClose={() => setAvpModalOpen(false)}
          onSubmit={resendToAvp}
        />
      )}
    </div>
  );
};

export default OfferApprovalProgress;