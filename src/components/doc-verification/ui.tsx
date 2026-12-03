'use client';
import React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/* Status badge colours shared by the dashboard and details page */
const TONES: Record<string, string> = {
  // document
  'Pending':            'bg-slate-100 text-slate-700 border-slate-200',
  'Pending Review':     'bg-slate-100 text-slate-700 border-slate-200',
  'Awaiting Upload':    'bg-slate-100 text-slate-700 border-slate-200',
  'In Progress':        'bg-blue-50 text-blue-700 border-blue-200',
  'Verified':           'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Rejected':           'bg-rose-50 text-rose-700 border-rose-200',
  'Re-upload Required': 'bg-amber-50 text-amber-800 border-amber-200',
  'Re-upload Requested':'bg-amber-50 text-amber-800 border-amber-200',
  // bgc
  'Not Started':        'bg-slate-100 text-slate-600 border-slate-200',
  'Completed':          'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Failed':             'bg-rose-50 text-rose-700 border-rose-200',
  'On Hold':            'bg-amber-50 text-amber-800 border-amber-200',
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold', TONES[status] || TONES.Pending, className)}>
      {status}
    </span>
  );
}

export function SectionHeader({ icon: Icon, title, right }: { icon?: any; title: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-t-xl border-b border-sky-100 bg-sky-50 px-5 py-3">
      <div className="flex items-center gap-2">
        {Icon && <Icon className="h-4 w-4 text-sky-700" />}
        <h3 className="text-sm font-bold text-sky-900">{title}</h3>
      </div>
      {right}
    </div>
  );
}

export function Modal({ open, title, onClose, children, wide, footer }: {
  open: boolean; title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={cn('flex max-h-[94vh] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl', wide ? 'max-w-5xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between gap-3 border-b border-sky-100 bg-sky-50 px-5 py-3">
          <h2 className="truncate text-sm font-bold text-sky-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-auto">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** POST to a module API route with the signed-in user's Firebase ID token */
export async function callApi<T = any>(user: any, url: string, body: unknown): Promise<T> {
  const token = await user?.getIdToken?.();
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed. Please try again.');
  return data as T;
}