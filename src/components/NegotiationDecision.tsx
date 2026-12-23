'use client';
// AVP's view of a CTC negotiation: details + Approve / Reject / Propose alternative.
// Used by the email link page and by the AVP approvals page.
import React, { useState } from 'react';

export type NegotiationCycle = {
  cycle: number; originalApprovedCtc: string; previousApprovedCtc: string; candidateExpectedCtc: string;
  revisedCtc: string | null; finalApprovedCtc: string | null; reason: string; hrComments: string; supportingComments: string;
  avpDecision: string | null; avpComments: string; requestedByName: string; requestedAt: number; decidedAt: number;
};
export type NegotiationInfo = { candidateId: string; candidateName: string; designation: string; cycles: NegotiationCycle[] };
type Mode = 'approve' | 'reject' | 'alternative';

const fmt = (ms: number) => ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const box: React.CSSProperties = { flex: '1 1 130px', border: '1px solid #E5E7EB', borderRadius: 10, padding: '10px 12px', background: '#F9FAFB' };
const field: React.CSSProperties = { width: '100%', borderRadius: 8, border: '1px solid #D1D5DB', padding: 10, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };
const lab: React.CSSProperties = { display: 'block', fontSize: 12, fontWeight: 600, color: '#374151', margin: '0 0 6px' };

const NegotiationDecision: React.FC<{
  info: NegotiationInfo; cycle: number;
  onDecide: (body: { decision: Mode; alternativeCtc: string; comments: string }) => Promise<{ decision: string; finalApprovedCtc: string }>;
}> = ({ info, cycle, onDecide }) => {
  const [mode, setMode] = useState<Mode>('approve');
  const [alt, setAlt] = useState('');
  const [comments, setComments] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ decision: string; finalApprovedCtc: string } | null>(null);
  const cur = info.cycles.find(c => c.cycle === cycle);
  if (!cur) return <p>This negotiation no longer exists.</p>;
  const earlier = info.cycles.filter(c => c.cycle < cycle);

  const result = done || (cur.avpDecision ? { decision: cur.avpDecision, finalApprovedCtc: cur.finalApprovedCtc || '' } : null);

  const submit = async () => {
    if (mode === 'reject' && !comments.trim()) { setError('Please add comments for the rejection.'); return; }
    if (mode === 'alternative' && !alt.trim()) { setError('Please enter the alternative CTC.'); return; }
    setBusy(true); setError('');
    try { setDone(await onDecide({ decision: mode, alternativeCtc: alt, comments })); }
    catch (e: any) { setError(e.message || 'Something went wrong.'); }
    finally { setBusy(false); }
  };

  const colors: Record<Mode, string> = { approve: '#059669', reject: '#DC2626', alternative: '#7C3AED' };
  const labels: Record<Mode, string> = { approve: 'Approve Revised CTC', reject: 'Reject Negotiation', alternative: 'Propose Alternative CTC' };

  return (
    <div>
      <p style={{ margin: 0, fontSize: 12, color: '#6B7280' }}>CTC negotiation · Cycle {cur.cycle}</p>
      <h2 style={{ margin: '4px 0 2px', fontSize: 20, fontWeight: 700 }}>{info.candidateName}</h2>
      <p style={{ margin: '0 0 14px', color: '#6B7280', fontSize: 13 }}>{info.designation}</p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div style={box}><div style={{ fontSize: 11, color: '#6B7280' }}>Original approved CTC</div><div style={{ fontSize: 17, fontWeight: 700 }}>{cur.originalApprovedCtc}</div></div>
        {cur.previousApprovedCtc !== cur.originalApprovedCtc && (
          <div style={box}><div style={{ fontSize: 11, color: '#6B7280' }}>Current approved CTC</div><div style={{ fontSize: 17, fontWeight: 700 }}>{cur.previousApprovedCtc}</div></div>
        )}
        <div style={{ ...box, background: '#F5F3FF', borderColor: '#DDD6FE' }}><div style={{ fontSize: 11, color: '#5B21B6' }}>Candidate expected CTC</div><div style={{ fontSize: 17, fontWeight: 700, color: '#5B21B6' }}>{cur.candidateExpectedCtc}</div></div>
      </div>
      {([['Negotiation reason', cur.reason], ['HR comments', cur.hrComments], ['Supporting comments', cur.supportingComments]] as const).map(([k, val]) => val ? (
        <p key={k} style={{ fontSize: 13, color: '#374151', margin: '0 0 8px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}><strong>{k}:</strong> {val}</p>
      ) : null)}
      <p style={{ fontSize: 11, color: '#6B7280', margin: '0 0 14px' }}>Requested by {cur.requestedByName || 'HR'} on {fmt(cur.requestedAt)}</p>

      {earlier.length > 0 && (
        <div style={{ fontSize: 12, color: '#374151', marginBottom: 14 }}>
          <strong>Earlier cycles</strong>
          {earlier.map(e => <div key={e.cycle} style={{ marginTop: 4 }}>Cycle {e.cycle}: asked {e.candidateExpectedCtc}, {e.avpDecision} ({e.finalApprovedCtc}) {fmt(e.decidedAt)}{e.avpComments ? ` · “${e.avpComments}”` : ''}</div>)}
        </div>
      )}

      {result ? (
        <div role="status" style={{ background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 10, padding: 14, fontSize: 13, color: '#065F46' }}>
          <strong>{result.decision}</strong><br />Approved CTC: {result.finalApprovedCtc}. {done ? 'HR will share this with the candidate.' : 'No further action is needed.'}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
            {(['approve', 'alternative', 'reject'] as Mode[]).map(m => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setError(''); }}
                style={{ flex: '1 1 140px', padding: '10px 8px', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer', border: `2px solid ${colors[m]}`, background: mode === m ? colors[m] : 'white', color: mode === m ? 'white' : colors[m] }}>
                {labels[m]}
              </button>
            ))}
          </div>
          {mode === 'approve' && <p style={{ fontSize: 13, color: '#374151', margin: '0 0 12px' }}>The approved CTC will change from {cur.previousApprovedCtc} to <strong>{cur.candidateExpectedCtc}</strong>.</p>}
          {mode === 'reject' && <p style={{ fontSize: 13, color: '#374151', margin: '0 0 12px' }}>The approved CTC stays at <strong>{cur.previousApprovedCtc}</strong>.</p>}
          {mode === 'alternative' && (
            <label style={{ ...lab, marginBottom: 12 }}>Alternative CTC (LPA) <span style={{ color: '#DC2626' }}>*</span>
              <input value={alt} onChange={e => { setAlt(e.target.value); setError(''); }} inputMode="decimal" placeholder={`Between ${cur.previousApprovedCtc} and ${cur.candidateExpectedCtc}`} style={{ ...field, marginTop: 6 }} />
            </label>
          )}
          <label style={lab}>Comments {mode === 'reject' ? <span style={{ color: '#DC2626' }}>*</span> : '(optional)'}
            <textarea value={comments} onChange={e => { setComments(e.target.value); setError(''); }} rows={3} style={{ ...field, marginTop: 6 }} />
          </label>
          {error && <p role="alert" style={{ color: '#DC2626', fontSize: 12, margin: '6px 0 0' }}>{error}</p>}
          <button type="button" onClick={submit} disabled={busy}
            style={{ marginTop: 12, width: '100%', padding: '12px 0', borderRadius: 8, border: 'none', fontWeight: 700, color: 'white', background: colors[mode], cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.7 : 1 }}>
            {busy ? 'Submitting…' : `Confirm: ${labels[mode]}`}
          </button>
        </>
      )}
    </div>
  );
};
export default NegotiationDecision;
