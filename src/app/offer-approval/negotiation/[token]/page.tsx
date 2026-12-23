'use client';
// PUBLIC page (opened from the AVP's email), next to /offer-approval/[token].
import React, { use, useEffect, useState } from 'react';
import NegotiationDecision, { type NegotiationInfo } from '@/components/NegotiationDecision';

export default function NegotiationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<(NegotiationInfo & { cycle: number }) | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/offer-approval/negotiation-decide?token=${encodeURIComponent(token)}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setInfo(d); })
      .catch(e => setError(e.message || 'This link is invalid.'));
  }, [token]);

  return (
    <div style={{ minHeight: '100vh', background: '#F5F6FA', padding: 16 }}>
      <div style={{ maxWidth: 560, margin: '40px auto', background: 'white', borderRadius: 14, padding: 24, border: '1px solid #E5E7EB', fontFamily: 'Segoe UI, system-ui' }}>
        {error ? <h2 style={{ margin: 0, color: '#991B1B' }}>⚠ {error}</h2> : !info ? 'Loading…' : (
          <NegotiationDecision info={info} cycle={info.cycle} onDecide={async body => {
            const r = await fetch('/api/offer-approval/negotiation-decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, token }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Something went wrong.');
            return d;
          }} />
        )}
      </div>
    </div>
  );
}
