'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  Scale,
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  HelpCircle,
  FileText
} from 'lucide-react';
import { fetchJson } from '@/lib/client-fetch';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { fmtDate } from '@/lib/utils';
import { formatAppealStatus, APPEAL_GROUNDS } from '@/lib/appeals';
import StatusBadge from '@/components/StatusBadge';

export default function AppealDetailPage() {
  const { id } = useParams();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [appeal, setAppeal] = useState(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await fetchJson(`/api/appeals/${encodeURIComponent(id)}`);
        if (res.status === 401) {
          window.location.replace(buildLoginRedirectUrl(`/appeals/${encodeURIComponent(id)}`));
          return;
        }
        if (!res.ok) {
          setError(res.error || 'Failed to load appeal details.');
          return;
        }
        setAppeal(res.data?.appeal);
      } catch {
        setError('Error loading appeal.');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 text-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600 mx-auto" />
        <p className="mt-3 text-sm text-slate-500">Loading appeal tracking details...</p>
      </div>
    );
  }

  if (error || !appeal) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <AlertTriangle size={36} className="mx-auto text-rose-500" />
          <h2 className="mt-4 text-xl font-bold">Appeal not found</h2>
          <p className="mt-2 text-sm text-slate-500">{error || 'Unable to find appeal records.'}</p>
          <Link href="/appeals" className="btn mt-6 bg-indigo-600 text-white text-xs">
            Back to Appeals
          </Link>
        </div>
      </div>
    );
  }

  const statusInfo = formatAppealStatus(appeal.status);
  const groundObj = APPEAL_GROUNDS.find((g) => g.id === appeal.grounds);
  const groundLabel = groundObj ? groundObj.label : appeal.grounds;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/appeals"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft size={16} /> Back to Appeals
        </Link>

        <Link
          href={`/application/${appeal.applicationId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline"
        >
          <span>View Original RTI ({appeal.applicationId})</span>
          <ExternalLink size={13} />
        </Link>
      </div>

      {/* Appeal Header Card */}
      <div className="card p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">
              First Appeal (Section 19(1))
            </span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${statusInfo.color}`}>
              {statusInfo.label}
            </span>
          </div>
          <h1 className="text-2xl font-black text-slate-900">{appeal.id}</h1>
          <p className="text-xs text-slate-500 mt-1">
            Filed on {fmtDate(appeal.createdAt)} before the First Appellate Authority
          </p>
        </div>

        <div className="sm:text-right text-xs text-slate-500 space-y-1">
          <p>Department: <span className="font-semibold text-slate-800">{appeal.application?.department?.name}</span></p>
          <p>Applicant: <span className="font-semibold text-slate-800">{appeal.user?.name}</span></p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main Details */}
        <div className="space-y-6 lg:col-span-2">
          {/* Decision / Disposal Order if any */}
          {appeal.orderDecision && (
            <div className="card p-6 border-emerald-200 bg-emerald-50/30">
              <h2 className="font-bold text-emerald-900 text-sm flex items-center gap-2 mb-2">
                <CheckCircle2 size={16} className="text-emerald-600" /> First Appellate Authority Order
              </h2>
              {appeal.orderDate && (
                <p className="text-xs text-slate-400 mb-3">Order passed on {fmtDate(appeal.orderDate)}</p>
              )}
              <div className="rounded-xl bg-white p-4 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed border border-emerald-100">
                {appeal.orderDecision}
              </div>
            </div>
          )}

          {/* Grounds & Facts */}
          <div className="card p-6 space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Grounds of Appeal</h3>
              <p className="text-sm font-semibold text-slate-800">{groundLabel}</p>
            </div>

            <div className="border-t pt-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">Statement of Facts</h3>
              <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed bg-slate-50 p-4 rounded-xl border border-slate-100">
                {appeal.description}
              </p>
            </div>

            <div className="border-t pt-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">Relief Sought from FAA</h3>
              <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed bg-slate-50 p-4 rounded-xl border border-slate-100">
                {appeal.reliefSought}
              </p>
            </div>
          </div>
        </div>

        {/* Sidebar Timeline */}
        <div>
          <div className="card p-6">
            <h2 className="font-bold text-sm text-slate-900 mb-4 flex items-center gap-2">
              <Clock size={16} className="text-indigo-600" /> Appeal Timeline
            </h2>

            {appeal.timeline && appeal.timeline.length > 0 ? (
              <div className="space-y-4 border-l-2 border-indigo-100 pl-4 ml-2">
                {appeal.timeline.map((ev, i) => (
                  <div key={ev.id || i} className="relative">
                    <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-indigo-600 ring-4 ring-white" />
                    <p className="text-xs font-bold text-slate-800">{formatAppealStatus(ev.status).label}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{ev.note}</p>
                    <p className="text-[10px] text-slate-400 mt-1">{fmtDate(ev.at)}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">Timeline not available.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
