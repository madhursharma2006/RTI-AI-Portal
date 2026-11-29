'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Scale,
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  Send,
  HelpCircle,
  FileText
} from 'lucide-react';
import { fetchJson } from '@/lib/client-fetch';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { fmtDate } from '@/lib/utils';
import { APPEAL_GROUNDS } from '@/lib/appeals';
import StatusBadge from '@/components/StatusBadge';

export default function FileAppealPage() {
  const { id } = useParams();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [app, setApp] = useState(null);
  const [role, setRole] = useState('');
  const [grounds, setGrounds] = useState(APPEAL_GROUNDS[0].id);
  const [description, setDescription] = useState('');
  const [reliefSought, setReliefSought] = useState('');

  useEffect(() => {
    async function loadApp() {
      setLoading(true);
      setError('');
      try {
        const res = await fetchJson(`/api/rti/${encodeURIComponent(id)}`);
        if (res.status === 401) {
          window.location.replace(buildLoginRedirectUrl(`/application/${encodeURIComponent(id)}/appeal`));
          return;
        }
        if (!res.ok) {
          setError(res.error || 'Failed to load application.');
          return;
        }
        const record = res.data?.record;
        if (!record) {
          setError('Application not found.');
          return;
        }
        setApp(record);
        setRole(res.data?.role || '');

        // Pre-select appropriate grounds based on status
        if (record.status === 'rejected') {
          setGrounds('refusal_rejection');
        } else if (record.status === 'under_review' && new Date(record.dueDate) < Date.now()) {
          setGrounds('no_response_overdue');
        } else if (record.status === 'responded') {
          setGrounds('incomplete_misleading');
        }
      } catch {
        setError('Error loading application.');
      } finally {
        setLoading(false);
      }
    }
    loadApp();
  }, [id]);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      const res = await fetchJson('/api/appeals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId: app.id,
          grounds,
          description: description.trim(),
          reliefSought: reliefSought.trim(),
        }),
      });

      if (!res.ok) {
        setError(res.error || 'Failed to submit appeal.');
        setSubmitting(false);
        return;
      }

      const appealId = res.data?.appeal?.id;
      router.push(`/appeals/${appealId}`);
    } catch {
      setError('An error occurred during submission.');
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600 mx-auto" />
        <p className="mt-3 text-sm text-slate-500">Loading application details...</p>
      </div>
    );
  }

  if (error && !app) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <AlertTriangle size={36} className="mx-auto text-rose-500" />
          <h2 className="mt-4 text-xl font-bold">Unable to file appeal</h2>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <Link href={`/application/${id}`} className="btn mt-6 bg-indigo-600 text-white inline-flex items-center gap-2">
            <ArrowLeft size={16} /> Back to Application
          </Link>
        </div>
      </div>
    );
  }

  if (app?.firstAppeal) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <CheckCircle2 size={36} className="mx-auto text-indigo-600" />
          <h2 className="mt-4 text-xl font-bold">Appeal Already Filed</h2>
          <p className="mt-2 text-sm text-slate-500">
            A First Appeal has already been submitted for this RTI application ({app.firstAppeal.id}).
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link href={`/appeals/${app.firstAppeal.id}`} className="btn-primary">
              View Appeal
            </Link>
            <Link href={`/application/${app.id}`} className="btn-ghost">
              Back to RTI
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isEligibleStatus =
    app &&
    (app.status === 'responded' ||
      app.status === 'rejected' ||
      (app.status === 'under_review' && new Date(app.dueDate).getTime() < Date.now()));

  if (app && (role === 'officer' || !isEligibleStatus)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="card p-8">
          <AlertTriangle size={36} className="mx-auto text-amber-500" />
          <h2 className="mt-4 text-xl font-bold">Not Eligible for First Appeal</h2>
          <p className="mt-2 text-sm text-slate-500">
            {role === 'officer'
              ? 'Only the citizen applicant who filed this RTI application can submit a First Appeal.'
              : 'A First Appeal under Section 19(1) can only be filed after an official decision (responded/rejected) or if the 30-day statutory deadline has expired without a response.'}
          </p>
          <Link href={`/application/${app.id}`} className="btn mt-6 bg-indigo-600 text-white inline-flex items-center gap-2">
            <ArrowLeft size={16} /> Back to Application
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link
        href={`/application/${id}`}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-indigo-600 mb-6"
      >
        <ArrowLeft size={16} /> Back to RTI Application ({id})
      </Link>

      <div className="card p-6 sm:p-8">
        {/* Header */}
        <div className="border-b border-slate-100 pb-5 mb-6">
          <div className="flex items-center gap-2.5 text-indigo-700 font-bold text-sm mb-1">
            <Scale size={18} /> First Appeal under Section 19(1)
          </div>
          <h1 className="text-2xl font-black text-slate-900">
            Memorandum of First Appeal
          </h1>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            File an appeal before the First Appellate Authority (FAA) against the decision, non-response, or partial disclosure by the Public Information Officer.
          </p>
        </div>

        {/* Linked RTI Summary */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 mb-6 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-700">RTI Application: {app.id}</span>
            <StatusBadge status={app.status} />
          </div>
          <p className="text-slate-600 font-medium">Subject: {app.subject}</p>
          <p className="text-slate-400">Filed on: {fmtDate(app.createdAt)}</p>
          {app.finalResponse && (
            <div className="mt-2 rounded-lg bg-white p-3 border border-slate-200">
              <p className="font-bold text-slate-700 mb-1">PIO Decision / Response:</p>
              <p className="text-slate-600 line-clamp-3 whitespace-pre-wrap">{app.finalResponse}</p>
            </div>
          )}
        </div>

        {error && (
          <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle size={16} className="shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Grounds of Appeal */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-700">
              Grounds of Appeal <span className="text-rose-500">*</span>
            </label>
            <select
              value={grounds}
              onChange={(e) => setGrounds(e.target.value)}
              className="input text-sm"
              required
            >
              {APPEAL_GROUNDS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>

          {/* Facts and Grounds Description */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-700">
              Facts & Reasons for Appeal <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="State the facts leading to the appeal and explain why the PIO's reply or lack of response is untenable under the RTI Act..."
              className="input text-sm resize-none"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              {description.length} characters (minimum 20 characters required)
            </p>
          </div>

          {/* Relief Sought */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-700">
              Relief Sought <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={reliefSought}
              onChange={(e) => setReliefSought(e.target.value)}
              placeholder="e.g. Issue directions to the PIO to provide complete certified copies without delay and waive any additional fees..."
              className="input text-sm resize-none"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              {reliefSought.length} characters (minimum 10 characters required)
            </p>
          </div>

          {/* Legal Note */}
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 text-xs text-indigo-900 leading-relaxed">
            <p className="font-bold flex items-center gap-1.5 mb-1 text-indigo-950">
              <HelpCircle size={14} /> Statutory Notice:
            </p>
            Under Section 19(6) of the RTI Act 2005, the First Appellate Authority is required to dispose of the appeal within 30 days of receipt, or within an extended period not exceeding 45 days for reasons recorded in writing.
          </div>

          {/* Submit Action */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
            <Link href={`/application/${id}`} className="btn-ghost text-xs">
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting || description.trim().length < 20 || reliefSought.trim().length < 10}
              className="btn bg-indigo-600 text-white hover:bg-indigo-700 inline-flex items-center gap-2"
            >
              <Send size={15} />
              <span>{submitting ? 'Submitting Appeal...' : 'Submit First Appeal'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
