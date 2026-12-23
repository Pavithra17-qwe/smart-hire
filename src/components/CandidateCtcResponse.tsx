'use client';
// HR records the candidate's answer to the approved CTC: Accepted / Request for Negotiation / Offer Declined.
import React, { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { parseLpa } from '@/lib/offerCtc';

type Choice = 'accepted' | 'negotiate' | 'declined';
const label: React.CSSProperties = { display: 'block', fontSize: '12px', fontWeight: 600, color: '#6B7280' };
const input: React.CSSProperties = { background: 'white', borderRadius: '8px', marginTop: '4px' };
const Req = () => <span style={{ color: '#DC2626' }}>*</span>;

const CandidateCtcResponse: React.FC<{
  candidate: any; approvedCtc: string; offeredCtc: string; declined: boolean;
  post: (url: string, body: any) => Promise<void>;
}> = ({ candidate, approvedCtc, offeredCtc, declined, post }) => {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [expected, setExpected] = useState('');
  const [reason, setReason] = useState('');
  const [hrComments, setHrComments] = useState('');
  const [supporting, setSupporting] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const pick = (c: Choice) => { setChoice(choice === c ? null : c); setErr(''); };
  const submit = async () => {
    if (choice === 'negotiate') {
      const e = parseLpa(expected), a = parseLpa(approvedCtc);
      if (e === null) { setErr('Enter a valid expected CTC in LPA, e.g. 9.'); return; }
      if (a !== null && e <= a) { setErr(`The expected CTC must be higher than the approved CTC (${approvedCtc}).`); return; }
      if (!reason.trim() || !hrComments.trim()) { setErr('Negotiation reason and HR comments are required.'); return; }
    }
    if (choice === 'declined' && !reason.trim()) { setErr('Please enter the reason the candidate declined.'); return; }
    setBusy(true); setErr('');
    try {
      if (choice === 'negotiate') await post('/api/offer-approval/negotiate', { expectedCtc: expected, reason, hrComments, supportingComments: supporting });
      else await post('/api/offer-approval/candidate-response', { response: choice, reason: choice === 'declined' ? reason : '' });
      setChoice(null); setExpected(''); setReason(''); setHrComments(''); setSupporting('');
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  const tab = (c: Choice, text: string, color: string) => (
    <button type="button" aria-pressed={choice === c} onClick={() => pick(c)}
      style={{ border: `1.5px solid ${color}`, background: choice === c ? color : 'white', color: choice === c ? 'white' : color, borderRadius: '8px', padding: '7px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>{text}</button>
  );
  const readOnly = (k: string, val: string) => <label style={label}>{k}<Input value={val} readOnly style={{ ...input, background: '#F3F4F6' }} /></label>;

  return (
    <div style={{ marginTop: '10px', border: '1px solid #DDD6FE', background: '#F8F7FF', borderRadius: '10px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <p style={{ fontSize: '12px', fontWeight: 700, color: '#4C1D95', margin: 0 }}>{declined ? 'Candidate wants a higher CTC?' : 'Candidate response'}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {!declined && tab('accepted', 'Accepted', '#059669')}
        {tab('negotiate', 'Request for Negotiation', '#7C3AED')}
        {!declined && tab('declined', 'Offer Declined', '#DC2626')}
      </div>

      {choice === 'accepted' && <p style={{ fontSize: '12px', color: '#374151', margin: 0 }}>Confirm that {candidate.candidateName || 'the candidate'} accepted <strong>{offeredCtc}</strong>. The next step is the Business Head approval.</p>}
      {choice === 'negotiate' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            {readOnly('Candidate Name', candidate.candidateName || '')}
            {readOnly('Candidate Email', candidate.candidateEmail || '')}
            {readOnly('Original AVP Approved CTC', candidate.offerApproval?.originalCtc || approvedCtc)}
            {candidate.offerApproval?.originalCtc && candidate.offerApproval.originalCtc !== approvedCtc && readOnly('Current Approved CTC', approvedCtc)}
            <label style={label}>Candidate Expected CTC (LPA) <Req /><Input value={expected} onChange={e => { setExpected(e.target.value); setErr(''); }} inputMode="decimal" placeholder="e.g. 9" style={input} /></label>
          </div>
          <label style={label}>Negotiation Reason <Req /><Textarea value={reason} onChange={e => { setReason(e.target.value); setErr(''); }} style={input} /></label>
          <label style={label}>HR Comments <Req /><Textarea value={hrComments} onChange={e => { setHrComments(e.target.value); setErr(''); }} style={input} /></label>
          <label style={label}>Supporting Comments (optional)<Textarea value={supporting} onChange={e => setSupporting(e.target.value)} style={input} /></label>
        </>
      )}
      {choice === 'declined' && <label style={label}>Reason <Req /><Textarea value={reason} onChange={e => { setReason(e.target.value); setErr(''); }} style={input} /></label>}

      {err && <p role="alert" style={{ color: '#DC2626', fontSize: '12px', margin: 0 }}>{err}</p>}
      {choice && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button onClick={submit} disabled={busy} style={{ background: '#7C3AED', color: 'white', fontWeight: 'bold' }}>
            {busy ? '⏳ Saving…' : choice === 'negotiate' ? '📨 Send to AVP' : choice === 'accepted' ? 'Confirm Accepted' : 'Confirm Declined'}
          </Button>
        </div>
      )}
    </div>
  );
};
export default CandidateCtcResponse;
