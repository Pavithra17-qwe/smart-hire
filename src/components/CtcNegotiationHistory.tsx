'use client';
// Read-only CTC negotiation history for the candidate profile (HR and admin). Hidden when there was no negotiation.
import React from 'react';

const ms = (t: any) => (t?.seconds ? t.seconds * 1000 : t?.toMillis ? t.toMillis() : 0);
const fmt = (t: any) => (ms(t) ? new Date(ms(t)).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const TONE: Record<string, [string, string]> = {
  'Revised CTC Approved': ['#D1FAE5', '#065F46'], 'Negotiation Rejected': ['#FEE2E2', '#991B1B'], 'Alternative CTC Proposed': ['#EDE9FE', '#5B21B6'],
};

const CtcNegotiationHistory: React.FC<{ candidate: any; role: string | null }> = ({ candidate, role }) => {
  const list: any[] = candidate?.ctcNegotiations || [];
  if (!list.length || (role !== 'hr' && role !== 'admin')) return null;
  return (
    <div style={{ background: 'white', borderRadius: '12px', padding: '20px' }}>
      <h2 style={{ fontWeight: 'bold', margin: '0 0 4px' }}>CTC Negotiation History</h2>
      <p style={{ fontSize: '12px', color: '#6B7280', margin: '0 0 14px' }}>Original AVP approved CTC: <strong>{list[0].originalApprovedCtc}</strong></p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {[...list].reverse().map(r => {
          const [bg, color] = TONE[r.avpDecision] || ['#FEF3C7', '#92400E'];
          return (
            <div key={r.cycle} style={{ border: '1px solid #E5E7EB', borderRadius: '10px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <span style={{ fontSize: '13px', fontWeight: 700 }}>Cycle {r.cycle}</span>
                <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '999px', background: bg, color }}>{r.avpDecision || 'Awaiting AVP'}</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 12px', marginBottom: '10px' }}>
                {([['Approved before', r.previousApprovedCtc], ['Candidate expected', r.candidateExpectedCtc], ['Revised by AVP', r.revisedCtc], ['Approved after', r.finalApprovedCtc]] as [string, string | null][]).map(([k, val]) => (
                  <div key={k}><p style={{ fontSize: '11px', color: '#6B7280', margin: 0 }}>{k}</p><p style={{ fontSize: '13px', fontWeight: 700, margin: 0 }}>{val || '—'}</p></div>
                ))}
              </div>
              {([
                ['Reason', r.reason], ['HR comments', r.hrComments], ['Supporting comments', r.supportingComments], ['AVP comments', r.avpComments],
                ['Requested', `${r.requestedBy?.name || 'HR'}, ${fmt(r.requestedAt)}`],
                ['Decided', r.avpDecision ? `${r.avp?.name} (${r.avp?.email}), ${fmt(r.decidedAt)}` : ''],
                ['Candidate response', r.candidateResponse ? `${r.candidateResponse}, ${fmt(r.candidateRespondedAt)}` : ''],
              ] as [string, string][]).map(([k, val]) => val ? (
                <p key={k} style={{ fontSize: '12px', color: '#374151', margin: '0 0 4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}><strong>{k}:</strong> {val}</p>
              ) : null)}
            </div>
          );
        })}
      </div>
    </div>
  );
};
export default CtcNegotiationHistory;
