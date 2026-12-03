'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Users, FileClock, Loader2, ShieldCheck, FileX2, Search, ArrowUpDown, ArrowUp, ArrowDown, Eye, XCircle, FileSearch,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { StatusBadge, SectionHeader } from '@/components/doc-verification/ui';
import {
  computeBgcOverall, computeDocOverall, inDocumentModule, toMs, fmtDate,
  type OverallDocStatus, type BgcOverall,
} from '@/lib/docVerification';

type Row = {
  id: string;
  name: string;
  email: string;
  position: string;
  docsSubmitted: number;
  docStatus: OverallDocStatus;
  docLabel: string;
  bgcStatus: BgcOverall;
  bgcFailed: number;
  submittedAt: number;
  updatedAt: number;
};

type SortKey = 'name' | 'position' | 'docsSubmitted' | 'docStatus' | 'bgcStatus' | 'submittedAt';

const DOC_ORDER: Record<OverallDocStatus, number> = { Rejected: 0, Pending: 1, 'In Progress': 2, Verified: 3 };
const BGC_ORDER: Record<BgcOverall, number> = { 'Not Started': 0, 'In Progress': 1, Completed: 2 };

export default function DocumentVerificationDashboard() {
  const { role, loading: authLoading } = useAuth();
  const allowed = role === 'hr' || role === 'admin';

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [docFilter, setDocFilter] = useState<'all' | OverallDocStatus>('all');
  const [bgcFilter, setBgcFilter] = useState<'all' | BgcOverall>('all');
  const [positionFilter, setPositionFilter] = useState('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'submittedAt', dir: 'desc' });

  // Live candidate data (same collection the rest of SmartHire uses — no copies)
  useEffect(() => {
    if (!allowed) return;
    const unsub = onSnapshot(
      collection(db, 'candidates'),
      snap => {
        const list: Row[] = [];
        snap.docs.forEach(d => {
          const c: any = { id: d.id, ...d.data() };
          if (!inDocumentModule(c)) return;
          const doc = computeDocOverall(c);
          const bgc = computeBgcOverall(c);
          list.push({
            id: d.id,
            name: c.candidateName || '—',
            email: c.candidateEmail || '',
            position: c.candidateDesignation || '—',
            docsSubmitted: Array.isArray(c.documents) && c.documents.length
              ? c.documents.length
              : Array.isArray(c.documentsPrevious) ? c.documentsPrevious.length : 0,
            docStatus: doc.status,
            docLabel: doc.label,
            bgcStatus: bgc.status,
            bgcFailed: bgc.failed,
            submittedAt: toMs(c.documentSubmittedAt) || toMs(c.documentUploadSentAt),
            updatedAt: Math.max(toMs(c.docVerificationUpdatedAt), toMs(c.bgcUpdatedAt), toMs(c.lastUpdated)),
          });
        });
        setRows(list);
        setLoading(false);
      },
      err => { console.error('[DocumentVerification] snapshot error', err); setError('Could not load candidates.'); setLoading(false); },
    );
    return () => unsub();
  }, [allowed]);

  const positions = useMemo(() => Array.from(new Set(rows.map(r => r.position).filter(p => p && p !== '—'))).sort(), [rows]);

  const stats = useMemo(() => ({
    total: rows.length,
    pending: rows.filter(r => r.docStatus === 'Pending').length,
    inProgress: rows.filter(r => r.docStatus === 'In Progress').length,
    verified: rows.filter(r => r.docStatus === 'Verified').length,
    rejected: rows.filter(r => r.docStatus === 'Rejected').length,
  }), [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter(r => {
      if (docFilter !== 'all' && r.docStatus !== docFilter) return false;
      if (bgcFilter !== 'all' && r.bgcStatus !== bgcFilter) return false;
      if (positionFilter !== 'all' && r.position !== positionFilter) return false;
      if (q && ![r.name, r.email, r.id, r.position].some(v => v.toLowerCase().includes(q))) return false;
      return true;
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      switch (sort.key) {
        case 'name':          return a.name.localeCompare(b.name) * dir;
        case 'position':      return a.position.localeCompare(b.position) * dir;
        case 'docsSubmitted': return (a.docsSubmitted - b.docsSubmitted) * dir;
        case 'docStatus':     return (DOC_ORDER[a.docStatus] - DOC_ORDER[b.docStatus]) * dir;
        case 'bgcStatus':     return (BGC_ORDER[a.bgcStatus] - BGC_ORDER[b.bgcStatus]) * dir;
        default:              return (a.submittedAt - b.submittedAt) * dir;
      }
    });
  }, [rows, search, docFilter, bgcFilter, positionFilter, sort]);

  const hasFilters = !!search || docFilter !== 'all' || bgcFilter !== 'all' || positionFilter !== 'all';
  const clearFilters = () => { setSearch(''); setDocFilter('all'); setBgcFilter('all'); setPositionFilter('all'); };
  const toggleSort = (key: SortKey) => setSort(s => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));

  if (authLoading) return <CenteredLoader text="Loading…" />;
  if (!allowed) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-2 text-center">
        <ShieldCheck className="h-10 w-10 text-muted-foreground/40" />
        <p className="font-semibold">You don&apos;t have access to this module.</p>
        <p className="text-sm text-muted-foreground">Document Verification &amp; Background Check is available to HR and Admin users only.</p>
      </div>
    );
  }
  if (loading) return <CenteredLoader text="Loading candidates…" />;

  const cards: { title: string; value: number; icon: any; accent: string; filter: 'all' | OverallDocStatus; desc: string }[] = [
    { title: 'Total Candidates',           value: stats.total,      icon: Users,      accent: 'bg-slate-500',   filter: 'all',         desc: 'At document stage' },
    { title: 'Documents Pending',          value: stats.pending,    icon: FileClock,  accent: 'bg-sky-500',     filter: 'Pending',     desc: 'Not yet reviewed' },
    { title: 'Verification In Progress',   value: stats.inProgress, icon: FileSearch, accent: 'bg-blue-600',    filter: 'In Progress', desc: 'Review started' },
    { title: 'Verified',                   value: stats.verified,   icon: ShieldCheck,accent: 'bg-emerald-500', filter: 'Verified',    desc: 'Mandatory docs approved' },
    { title: 'Rejected / Re-upload Required', value: stats.rejected, icon: FileX2,    accent: 'bg-rose-500',    filter: 'Rejected',    desc: 'Needs candidate action' },
  ];

  return (
    <div className="w-full space-y-6 pb-10">
      {/* ── Summary cards (click to filter) ── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map(card => {
          const active = docFilter === card.filter && (card.filter !== 'all' || !hasFilters);
          return (
            <button key={card.title} type="button" onClick={() => setDocFilter(card.filter)} className="text-left">
              <Card className={cn('h-full border shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md', active && card.filter !== 'all' && 'ring-2 ring-primary/40')}>
                <CardContent className="p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold uppercase leading-tight tracking-wider text-muted-foreground">{card.title}</p>
                      <p className="mt-1.5 text-3xl font-black">{card.value}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{card.desc}</p>
                    </div>
                    <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white', card.accent)}>
                      <card.icon className="h-4 w-4" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      {/* ── Candidates table ── */}
      <Card className="overflow-hidden border shadow-sm">
        <SectionHeader icon={Users} title={`Candidates (${visible.length}${visible.length !== rows.length ? ` of ${rows.length}` : ''})`} />

        {/* Search + filters */}
        <div className="flex flex-col gap-3 border-b bg-white p-4 lg:flex-row lg:items-end">
          <div className="flex-1 space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, email, candidate ID or position" className="h-10 rounded-lg pl-9" />
            </div>
          </div>
          <FilterSelect label="Document Status" value={docFilter} onChange={v => setDocFilter(v as any)}
            options={[['all', 'All'], ['Pending', 'Pending'], ['In Progress', 'In Progress'], ['Verified', 'Verified'], ['Rejected', 'Rejected / Re-upload']]} />
          <FilterSelect label="BGC Status" value={bgcFilter} onChange={v => setBgcFilter(v as any)}
            options={[['all', 'All'], ['Not Started', 'Not Started'], ['In Progress', 'In Progress'], ['Completed', 'Completed']]} />
          <FilterSelect label="Position" value={positionFilter} onChange={setPositionFilter}
            options={[['all', 'All Positions'], ...positions.map(p => [p, p] as [string, string])]} />
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="h-10 shrink-0 gap-1.5 rounded-lg border text-xs">
              <XCircle className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>

        {error && <p className="px-5 py-3 text-sm text-rose-600">{error}</p>}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <SortTh label="Candidate Name" k="name" sort={sort} onSort={toggleSort} />
                <th className="px-4 py-3 font-semibold">Candidate ID</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <SortTh label="Position" k="position" sort={sort} onSort={toggleSort} />
                <SortTh label="Documents" k="docsSubmitted" sort={sort} onSort={toggleSort} />
                <SortTh label="Document Status" k="docStatus" sort={sort} onSort={toggleSort} />
                <SortTh label="BGC Status" k="bgcStatus" sort={sort} onSort={toggleSort} />
                <SortTh label="Submitted" k="submittedAt" sort={sort} onSort={toggleSort} />
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {visible.map(r => (
                <tr key={r.id} className="transition-colors hover:bg-sky-50/40">
                  <td className="px-4 py-3">
                    <Link href={`/document-verification/${r.id}`} className="font-semibold text-foreground hover:text-primary hover:underline">{r.name}</Link>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground" title={r.id}>{r.id.slice(0, 10)}…</td>
                  <td className="max-w-[220px] truncate px-4 py-3 text-muted-foreground" title={r.email}>{r.email || '—'}</td>
                  <td className="px-4 py-3">{r.position}</td>
                  <td className="px-4 py-3 font-semibold">{r.docsSubmitted}</td>
                  <td className="px-4 py-3"><StatusBadge status={r.docLabel === 'Re-upload Required' ? r.docLabel : r.docStatus} /></td>
                  <td className="px-4 py-3">
                    <StatusBadge status={r.bgcStatus} />
                    {r.bgcFailed > 0 && <span className="ml-1.5 text-[11px] font-semibold text-rose-600">{r.bgcFailed} failed</span>}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{r.submittedAt ? fmtDate(r.submittedAt) : '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 rounded-lg text-xs">
                      <Link href={`/document-verification/${r.id}`}><Eye className="h-3.5 w-3.5" /> View Details</Link>
                    </Button>
                  </td>
                </tr>
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={9} className="px-4 py-14 text-center text-sm text-muted-foreground">
                    {rows.length ? 'No candidates match your search or filters.' : 'No candidates have reached the document verification stage yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="w-full space-y-1.5 lg:w-48">
      <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-10 rounded-lg text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function SortTh({ label, k, sort, onSort }: { label: string; k: SortKey; sort: { key: SortKey; dir: 'asc' | 'desc' }; onSort: (k: SortKey) => void }) {
  const active = sort.key === k;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className="px-4 py-3 font-semibold">
      <button type="button" onClick={() => onSort(k)} className={cn('inline-flex items-center gap-1 uppercase tracking-wider hover:text-foreground', active && 'text-foreground')}>
        {label} <Icon className="h-3 w-3" />
      </button>
    </th>
  );
}

function CenteredLoader({ text }: { text: string }) {
  return (
    <div className="flex h-[60vh] items-center justify-center gap-3">
      <Loader2 className="h-7 w-7 animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  );
}
