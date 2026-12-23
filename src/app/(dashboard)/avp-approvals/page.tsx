'use client';
// AVP dashboard: CTC negotiations waiting for the signed-in AVP (matched by login email on the server).
import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import NegotiationDecision, { type NegotiationInfo } from '@/components/NegotiationDecision';

export default function AvpApprovalsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<NegotiationInfo[] | null>(null);
  const [error, setError] = useState('');

  const call = useCallback(async (url: string, body?: unknown) => {
    const idToken = await (user as any)?.getIdToken?.();
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${idToken}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong.');
    return d;
  }, [user]);

  useEffect(() => {
    if (!user) return;
    call('/api/offer-approval/avp-queue').then(d => setItems(d.items)).catch(e => setError(e.message));
  }, [user, call]);

  return (
    <div style={{ fontFamily: 'Segoe UI, system-ui', background: '#F5F6FA', padding: 24, minHeight: '100%' }}>
      <h1 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 4px' }}>CTC Negotiations</h1>
      <p style={{ fontSize: 13, color: '#6B7280', margin: '0 0 18px' }}>Requests waiting for your decision</p>
      {error ? <p role="alert" style={{ color: '#DC2626', fontSize: 13 }}>{error}</p>
        : !items ? <p style={{ fontSize: 13, color: '#6B7280' }}>Loading…</p>
          : items.length === 0 ? <div style={{ background: 'white', border: '1px solid #E5E7EB', borderRadius: 12, padding: 24, fontSize: 13, color: '#6B7280' }}>No negotiations are waiting for you.</div>
            : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(420px, 100%), 1fr))', gap: 16, alignItems: 'start' }}>
                {items.map(it => {
                  const cycle = it.cycles[it.cycles.length - 1].cycle;
                  return (
                    <div key={`${it.candidateId}-${cycle}`} style={{ background: 'white', border: '1px solid #E5E7EB', borderRadius: 12, padding: 20 }}>
                      <NegotiationDecision info={it} cycle={cycle} onDecide={b => call('/api/offer-approval/negotiation-decide', { ...b, candidateId: it.candidateId, cycle })} />
                    </div>
                  );
                })}
              </div>
            )}
    </div>
  );
}
