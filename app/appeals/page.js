'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Scale,
  Inbox,
  ArrowRight,
  RefreshCw,
  AlertTriangle,
  Clock,
  CheckCircle2,
  ExternalLink
} from 'lucide-react';
import { fetchJson } from '@/lib/client-fetch';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { fmtDate } from '@/lib/utils';
import { formatAppealStatus } from '@/lib/appeals';

export default function AppealsListPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [appeals, setAppeals] = useState([]);

  async function loadAppeals() {
    setLoading(true);
    setError('');
    try {
      const res = await fetchJson('/api/appeals');
      if (res.status === 401) {
        window.location.replace(buildLoginRedirectUrl('/appeals'));
        return;
      }
      if (!res.ok) {
        setError(res.error || 'Failed to load appeals.');
        return;
      }
      setAppeals(res.data?.appeals || []);
    } catch {
      setError('An error occurred while loading appeals.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAppeals();
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 text-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600 mx-auto" />
        <p className="mt-3 text-sm text-slate-500">Loading your first appeals...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <AlertTriangle size={36} className="mx-auto text-rose-500" />
          <h2 className="mt-4 text-xl font-bold">Unable to load appeals</h2>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button onClick={loadAppeals} className="btn mt-6 bg-indigo-600 text-white">
            <RefreshCw size={16} /> Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Scale className="text-indigo-600" size={24} /> First Appeals (Sec 19(1))
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Track appeals submitted before the First Appellate Authority regarding your RTI applications.
          </p>
        </div>

        <button
          onClick={loadAppeals}
          className="btn-ghost !p-2 self-start text-slate-500 hover:text-slate-800"
          title="Refresh"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {appeals.length === 0 ? (
        <div className="card p-12 text-center">
          <Inbox size={42} className="mx-auto text-slate-300" />
          <h2 className="mt-3 text-base font-bold text-slate-700">No First Appeals filed</h2>
          <p className="mt-1 text-xs text-slate-400 max-w-sm mx-auto">
            You can file a First Appeal under Section 19(1) if your application is rejected, unsatisfied, or past its statutory deadline.
          </p>
          <Link href="/dashboard" className="btn mt-6 bg-indigo-600 text-white text-xs">
            Go to Dashboard
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {appeals.map((appeal) => {
            const statusInfo = formatAppealStatus(appeal.status);
            return (
              <div
                key={appeal.id}
                className="card p-5 transition hover:border-indigo-300 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-indigo-700 text-sm">
                      {appeal.id}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusInfo.color}`}>
                      {statusInfo.label}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 font-semibold truncate">
                    RTI: {appeal.applicationId} — {appeal.application?.subject || 'RTI Application'}
                  </p>

                  <p className="text-[11px] text-slate-400">
                    Department: {appeal.application?.department?.name || 'Public Authority'} • Filed {fmtDate(appeal.createdAt)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    href={`/appeals/${appeal.id}`}
                    className="btn bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <span>View Appeal</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
