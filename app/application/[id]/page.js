'use client';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Sparkles, Save, RefreshCw, Send, XCircle, Shuffle, AlertTriangle, History, Brain, ArrowLeft, Paperclip, FileText, Download, Upload, Printer, Scale } from 'lucide-react';
import StatusBadge from '@/components/StatusBadge';
import Timeline from '@/components/Timeline';
import { DEPARTMENTS, getDepartment } from '@/lib/departments';
import { fetchJson } from '@/lib/client-fetch';
import { parseUploadHttpResponse, validateSelectedDocumentFiles } from '@/lib/document-validation';
import { buildLoginRedirectUrl } from '@/lib/redirect';
import { fmtDate, daysLeft } from '@/lib/utils';

export default function Application() {
  const { id } = useParams();
  const safeNextPath = `/application/${encodeURIComponent(Array.isArray(id) ? id[0] : id || '')}`;
  const [rec, setRec] = useState(null);
  const [role, setRole] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [reason, setReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docError, setDocError] = useState('');
  const docInputRef = useRef(null);

  const handleDocUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateSelectedDocumentFiles([file], rec?.documents || []);
    if (!validation.ok) {
      setDocError(validation.error);
      e.target.value = '';
      return;
    }
    setDocError('');
    setUploadingDoc(true);
    try {
      const fd = new FormData();
      fd.append('applicationId', rec.id);
      fd.append('file', file);
      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        body: fd,
      });
      if (res.status === 401) {
        window.location.replace(buildLoginRedirectUrl(safeNextPath));
        return;
      }
      const parsed = await parseUploadHttpResponse(res);
      if (!parsed.ok) {
        setDocError(parsed.error || 'Failed to upload document.');
      } else {
        await load();
      }
    } catch {
      setDocError('Network error while uploading document. Please try again.');
    } finally {
      setUploadingDoc(false);
      e.target.value = '';
    }
  };

  const load = async () => {
    setLoadError('');
    const out = await fetchJson(`/api/rti/${encodeURIComponent(id)}`);
    if (out.status === 401) {
      window.location.replace(buildLoginRedirectUrl(safeNextPath));
      return;
    }
    if (!out.ok) {
      if (out.status === 404 || out.status === 403) {
        setNotFound(true);
      } else {
        setLoadError(out.error);
      }
      return;
    }
    if (!out.data?.record) {
      setLoadError('Unexpected response from the server.');
      return;
    }
    setRec(out.data.record);
    setRole(out.data.role);
    setDraft(out.data.record.draft || '');
  };
  useEffect(() => { load(); }, [id]);

  const act = async (action, extra = {}) => {
    setBusy(action);
    setMsg(null);
    const out = await fetchJson(`/api/rti/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...extra }),
    });
    setBusy('');
    if (out.status === 401) {
      window.location.replace(buildLoginRedirectUrl(safeNextPath));
      return;
    }
    if (!out.ok) {
      if (out.status === 403) {
        const meOut = await fetchJson('/api/auth/me');
        if (meOut.status === 401 || (meOut.ok && !meOut.data?.user)) {
          window.location.replace(buildLoginRedirectUrl(safeNextPath));
          return;
        }
      }
      return setMsg({ ok: false, t: out.error });
    }
    setMsg({ ok: true, t: out.data?.message || 'Saved' });
    if (action === 'transfer') return (window.location.href = '/dashboard');
    if (out.data?.record) {
      setRec(out.data.record);
      setDraft(out.data.record.draft || '');
    }
    setShowReject(false);
  };

  if (loadError) return <p className="py-20 text-center text-rose-600">{loadError}</p>;
  if (notFound) return <p className="py-20 text-center text-slate-500">Application not found or access denied.</p>;
  if (!rec) return <p className="py-20 text-center text-slate-500">Loading…</p>;

  const isOfficer = role === 'officer';
  const open = rec.status === 'under_review';
  const dept = getDepartment(rec.departmentId);
  const left = daysLeft(rec.dueDate);
  const hasOfficialDecision = rec.status === 'responded' || rec.status === 'rejected';

  return (
    <div className="animate-fade-up space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-indigo-600"><ArrowLeft size={14} /> Back to dashboard</Link>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/pdf/application/${encodeURIComponent(rec.id)}`}
            download
            className="btn-ghost !py-1.5 !px-3 text-xs"
          >
            <Download size={14} /> Application PDF
          </a>
          {hasOfficialDecision && (
            <a
              href={`/api/pdf/response/${encodeURIComponent(rec.id)}`}
              download
              className="btn-ghost !py-1.5 !px-3 text-xs text-indigo-700 border-indigo-200 hover:bg-indigo-50"
            >
              <Download size={14} /> Response PDF
            </a>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-ghost !py-1.5 !px-3 text-xs"
          >
            <Printer size={14} /> Print
          </button>
        </div>
      </div>

      <div className="card flex flex-wrap items-start justify-between gap-4 p-6">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-indigo-600">{rec.id}</p>
          <h1 className="text-xl sm:text-2xl font-extrabold break-words">{rec.subject}</h1>
          <p className="mt-1 text-sm text-slate-500">{dept.emoji} {dept.name} • Filed {fmtDate(rec.createdAt)}{isOfficer && ` • By ${rec.applicantName}`}</p>
        </div>
        <div className="text-left sm:text-right shrink-0">
          <StatusBadge status={rec.status} />
          {open && <p className={`mt-2 text-sm font-semibold ${left < 0 ? 'text-rose-600' : 'text-slate-500'}`}>{left < 0 ? `${-left} days overdue` : `${left} days left`}</p>}
          {rec.firstAppeal && (
            <Link href={`/appeals/${rec.firstAppeal.id}`} className="no-print mt-2 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline">
              <Scale size={12} /> Appeal: {rec.firstAppeal.id}
            </Link>
          )}
        </div>
      </div>

      {msg && <p className={`rounded-xl px-4 py-3 text-sm font-medium ${msg.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{msg.t}</p>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-6">
            <h2 className="font-bold">Information requested</h2>
            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{rec.description}</p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-slate-100 px-3 py-1">Fee: ₹{rec.fee}{rec.bpl && ' (BPL)'}</span>
              <span className="rounded-full bg-slate-100 px-3 py-1">Due: {fmtDate(rec.dueDate)}</span>
              {rec.urgent && <span className="rounded-full bg-rose-100 px-3 py-1 font-bold text-rose-600">URGENT – Life/Liberty</span>}
            </div>
          </section>

          {/* Supporting Documents Section */}
          <section className="card p-6">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-bold">
                <Paperclip size={18} className="text-indigo-600" /> Supporting Documents
              </h2>
              <span className="text-xs text-slate-400">
                {(rec.documents?.length || 0)}/3 attached
              </span>
            </div>

            {docError && (
              <p className="mt-2 text-xs text-rose-600">{docError}</p>
            )}

            {rec.documents && rec.documents.length > 0 ? (
              <div className="mt-3 space-y-2">
                {rec.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <FileText size={16} className="text-indigo-600 shrink-0" />
                      <div className="truncate">
                        <p className="font-semibold text-slate-800 truncate">{doc.fileName}</p>
                        <p className="text-[11px] text-slate-400">
                          {(doc.fileSize / 1024).toFixed(0)} KB • {fmtDate(doc.createdAt)}
                        </p>
                      </div>
                    </div>
                    <a
                      href={`/api/documents/${doc.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="no-print btn-ghost !py-1 !px-2.5 inline-flex items-center gap-1 text-xs text-indigo-600 font-semibold shrink-0"
                    >
                      <Download size={13} /> View
                    </a>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-500">
                No supporting documents attached to this application.
              </p>
            )}

            {(!isOfficer || role === 'citizen') && open && (rec.documents?.length || 0) < 3 && (
              <div className="no-print mt-4 border-t pt-3">
                <input
                  ref={docInputRef}
                  id="application-doc-upload"
                  type="file"
                  disabled={uploadingDoc}
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={handleDocUpload}
                  className="sr-only"
                />
                <button
                  type="button"
                  disabled={uploadingDoc}
                  onClick={() => docInputRef.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100/50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Upload size={13} />
                  <span>{uploadingDoc ? 'Uploading document...' : 'Attach additional document'}</span>
                </button>
              </div>
            )}
          </section>

          {/* CITIZEN: response */}
          {!isOfficer && (rec.status === 'responded' || rec.status === 'rejected') && (
            <section className={`card p-6 ${rec.status === 'rejected' ? 'border-rose-200' : 'border-emerald-200'}`}>
              <h2 className="font-bold">{rec.status === 'responded' ? '✅ Official response' : '❌ Application rejected'}</h2>
              <p className="mt-1 text-xs text-slate-500">Issued on {fmtDate(rec.responseDate)}</p>
              <pre className="mt-4 whitespace-pre-wrap rounded-xl bg-slate-50 p-4 font-sans text-sm leading-relaxed">{rec.finalResponse}</pre>
              <div className="no-print mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                <p className="text-xs text-slate-500">
                  {rec.firstAppeal
                    ? `First Appeal (${rec.firstAppeal.id}) has been filed for this application.`
                    : 'Not satisfied? You can file a first appeal under Section 19(1) within 30 days.'}
                </p>
                {rec.firstAppeal ? (
                  <Link href={`/appeals/${rec.firstAppeal.id}`} className="btn-ghost !py-1.5 text-xs font-semibold text-indigo-700">
                    View First Appeal →
                  </Link>
                ) : (
                  <Link href={`/application/${rec.id}/appeal`} className="btn-primary !py-1.5 text-xs">
                    File First Appeal →
                  </Link>
                )}
              </div>
            </section>
          )}
          {!isOfficer && open && (
            <section className="card p-6 text-sm text-slate-600 space-y-3">
              <p>⏳ Your application is being reviewed by the Public Information Officer. You’ll see the response here once approved.</p>
              {rec.firstAppeal ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-indigo-50 p-3 text-xs text-indigo-900">
                  <span>First Appeal ({rec.firstAppeal.id}) is currently active.</span>
                  <Link href={`/appeals/${rec.firstAppeal.id}`} className="font-semibold text-indigo-700 hover:underline">
                    View Appeal →
                  </Link>
                </div>
              ) : left < 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                  <span>Statutory response deadline has passed. You may file a First Appeal for deemed refusal under Section 19(1).</span>
                  <Link href={`/application/${rec.id}/appeal`} className="btn-danger !py-1.5 !bg-rose-600 !text-white text-xs shrink-0">
                    File First Appeal →
                  </Link>
                </div>
              ) : null}
            </section>
          )}

          {/* OFFICER: draft editor */}
          {isOfficer && (
            <section className="card p-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-bold"><Sparkles size={18} className="text-violet-600" /> {open ? 'AI-generated draft response' : 'Final response'}</h2>
                {open && <button className="no-print btn-ghost !py-1.5 text-xs" disabled={!!busy} onClick={() => act('regenerate')}><RefreshCw size={14} className={busy === 'regenerate' ? 'animate-spin' : ''} /> Regenerate</button>}
              </div>
              <textarea className="input min-h-[360px] font-mono text-[13px] leading-relaxed" value={draft} onChange={(e) => setDraft(e.target.value)} readOnly={!open} />
              {open && (
                <div className="no-print">
                  <p className="mt-2 text-xs text-amber-600">⚠ Review carefully. Replace every [Officer: …] placeholder and delete precedent notes before approving.</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className="btn-ghost" disabled={!!busy} onClick={() => act('save_draft', { draft })}><Save size={16} /> Save draft</button>
                    <button className="btn-green" disabled={!!busy} onClick={() => act('approve', { finalResponse: draft })}><Send size={16} /> {busy === 'approve' ? 'Sending…' : 'Approve & send'}</button>
                    <button className="btn-danger" disabled={!!busy} onClick={() => setShowReject(!showReject)}><XCircle size={16} /> Reject</button>
                  </div>
                  {showReject && (
                    <div className="mt-4 space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-4">
                      <label className="label">Reason for rejection (cite section, e.g. 8(1)(j))</label>
                      <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
                      <button className="btn-danger !bg-rose-600 !text-white" disabled={!!busy} onClick={() => act('reject', { reason })}>{busy === 'reject' ? 'Rejecting…' : 'Confirm rejection'}</button>
                    </div>
                  )}
                  <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
                    <Shuffle size={16} className="text-slate-500" />
                    <span className="text-sm text-slate-600">Wrong department? Transfer (Sec 6(3)):</span>
                    <select className="input !w-auto max-w-full" disabled={!!busy} value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
                      <option value="">Select…</option>
                      {DEPARTMENTS.filter((d) => d.id !== rec.departmentId).map((d) => <option key={d.id} value={d.id}>{d.emoji} {d.name}</option>)}
                    </select>
                    <button className="btn-ghost !py-2" disabled={!transferTo || !!busy} onClick={() => act('transfer', { departmentId: transferTo })}>{busy === 'transfer' ? 'Transferring…' : 'Transfer'}</button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        <div className="space-y-6">
          {/* OFFICER: AI insights */}
          {isOfficer && rec.ai && (
            <section className="card space-y-4 p-6">
              <h2 className="flex items-center gap-2 font-bold"><Brain size={18} className="text-indigo-600" /> AI insights <span className="ml-auto rounded-full bg-slate-100 px-2 py-0.5 text-[10px] uppercase">{rec.ai.engine}</span></h2>
              <div>
                <div className="mb-1 flex justify-between text-xs"><span>Routing confidence</span><b>{rec.ai.confidence}%</b></div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-orange-500 to-green-600" style={{ width: `${rec.ai.confidence}%` }} /></div>
              </div>
              <p className="text-sm"><b>Category:</b> {rec.ai.category}</p>
              <p className="text-sm"><b>Summary:</b> {rec.ai.summary}</p>
              {rec.ai.keywords?.length > 0 && <div className="flex flex-wrap gap-1.5">{rec.ai.keywords.map((k) => <span key={k} className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">{k}</span>)}</div>}
              {rec.ai.exemptionFlag && <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800"><AlertTriangle size={16} className="shrink-0" /> Possible exemption: {rec.ai.exemptionFlag}</p>}
              {rec.ai.isValidRequest === false && <p className="flex gap-2 rounded-xl bg-rose-50 p-3 text-xs text-rose-700"><AlertTriangle size={16} className="shrink-0" /> May be an opinion/hypothetical rather than a request for existing information.</p>}
            </section>
          )}

          {isOfficer && (
            <section className="card p-6">
              <h2 className="mb-3 flex items-center gap-2 font-bold"><History size={18} className="text-indigo-600" /> Similar past RTIs</h2>
              {rec.ai?.similar?.length ? (
                <ul className="space-y-3">
                  {rec.ai.similar.map((s) => (
                    <li key={s.id} className="rounded-xl bg-slate-50 p-3 text-xs">
                      <div className="flex justify-between"><b className="text-indigo-600">{s.id}</b><span className="font-bold text-emerald-600">{s.score}%</span></div>
                      <p className="mt-1 text-slate-600">{s.subject}</p>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-500">No precedent found.</p>}
            </section>
          )}

          <section className="card p-6">
            <h2 className="mb-4 font-bold">Activity timeline</h2>
            <Timeline items={rec.timeline} />
          </section>
        </div>
      </div>
    </div>
  );
}
