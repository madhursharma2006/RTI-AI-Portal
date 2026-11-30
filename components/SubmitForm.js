'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Send, Brain, Search, CheckCircle2, Info, Mic, Sparkles, ShieldAlert, Lightbulb, Paperclip, X, FileText, Wand2, Undo2, AlertTriangle } from 'lucide-react';
import { getDepartment } from '@/lib/departments';
import { fetchJson } from '@/lib/client-fetch';
import { parseUploadHttpResponse, validateSelectedDocumentFiles } from '@/lib/document-validation';
import {
  appendSpeechTranscript,
  startSpeechRecognitionSession,
} from '@/lib/voice';
import { fmtDate } from '@/lib/utils';

const EXAMPLES = [
  { s: 'Road repair status near Rampur village', d: 'Please provide the tender details, contractor name, sanctioned amount and current status of repair work of the pothole-ridden road connecting Rampur village to the district highway.' },
  { s: 'Pending scholarship applications at Govt College', d: 'Kindly provide the list of pending scholarship applications of SC/ST students at the Government College for the last academic year along with reasons for delay.' },
  { s: 'Medicine stock at community health centre', d: 'Please provide the month-wise stock position of essential medicines and the number of doctors and nurses posted at the Community Health Centre for the last financial year.' },
];

const COLORS = ['#f97316', '#6366f1', '#16a34a', '#eab308', '#ec4899', '#06b6d4'];

function Confetti() {
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      {Array.from({ length: 48 }).map((_, i) => (
        <span key={i} className="confetti" style={{ left: `${(i * 37) % 100}%`, background: COLORS[i % COLORS.length], animationDelay: `${(i % 12) * 0.1}s`, animationDuration: `${2.4 + (i % 5) * 0.35}s` }} />
      ))}
    </div>
  );
}

export default function SubmitForm() {
  const [f, setF] = useState({ subject: '', description: '', bpl: false, urgent: false });
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploadingDocs, setUploadingDocs] = useState(false);
  const [err, setErr] = useState('');
  const [docErr, setDocErr] = useState('');
  const [res, setRes] = useState(null);
  const [preview, setPreview] = useState(null);
  const [pLoading, setPLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceErr, setVoiceErr] = useState('');
  const [interimVoice, setInterimVoice] = useState('');
  const [assistLoading, setAssistLoading] = useState(false);
  const [assistError, setAssistError] = useState('');
  const [assistResult, setAssistResult] = useState(null);
  const [prevDescription, setPrevDescription] = useState(null);
  const voiceSessionRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    return () => {
      if (voiceSessionRef.current) {
        voiceSessionRef.current.abort();
        voiceSessionRef.current = null;
      }
    };
  }, []);

  // live AI preview while typing
  useEffect(() => {
    const text = `${f.subject} ${f.description}`.trim();
    if (text.length < 20) { setPreview(null); return; }
    const controller = new AbortController();
    const t = setTimeout(async () => {
      setPLoading(true);
      const out = await fetchJson('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      if (!out.aborted) {
        if (out.ok && out.data) setPreview(out.data);
        setPLoading(false);
      }
    }, 600);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [f.subject, f.description]);

  const stopVoice = () => {
    const session = voiceSessionRef.current;
    voiceSessionRef.current = null;
    setListening(false);
    setInterimVoice('');
    session?.stop();
  };

  const toggleVoice = () => {
    if (listening || voiceSessionRef.current) {
      stopVoice();
      return;
    }

    setVoiceErr('');
    setInterimVoice('');

    const session = startSpeechRecognitionSession({
      win: typeof window !== 'undefined' ? window : undefined,
      lang: 'en-IN',
      onTranscript: (finalTranscript) => {
        setF((p) => ({
          ...p,
          description: appendSpeechTranscript(p.description, finalTranscript),
        }));
      },
      onInterim: (interim) => setInterimVoice(interim),
      onError: (msg) => setVoiceErr(msg),
      onEnd: () => {
        voiceSessionRef.current = null;
        setListening(false);
        setInterimVoice('');
      },
    });

    if (!session.ok) {
      voiceSessionRef.current = null;
      setListening(false);
      setInterimVoice('');
      setVoiceErr(session.error);
      return;
    }

    voiceSessionRef.current = session;
    setListening(true);
  };

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const result = validateSelectedDocumentFiles(files, attachments);
    if (!result.ok) {
      setDocErr(result.error);
      e.target.value = '';
      return;
    }
    setAttachments((prev) => [...prev, ...result.files]);
    setDocErr('');
    e.target.value = '';
  };

  const removeAttachment = (index) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
    setDocErr('');
  };

  const requestWritingAssist = async () => {
    const trimmed = f.description.trim();
    if (trimmed.length < 15) {
      setAssistError('Please enter at least 15 characters in your request before using the writing assistant.');
      return;
    }
    setAssistLoading(true);
    setAssistError('');
    const out = await fetchJson('/api/ai/writing-assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: f.subject, text: trimmed }),
    });
    setAssistLoading(false);
    if (!out.ok) {
      setAssistError(out.error || 'Unable to generate wording suggestions right now.');
      return;
    }
    if (!out.data?.improvedText) {
      setAssistError('Unexpected response from writing assistant.');
      return;
    }
    setAssistResult(out.data);
  };

  const applySuggestion = () => {
    if (!assistResult?.improvedText) return;
    setPrevDescription(f.description);
    setF((prev) => ({ ...prev, description: assistResult.improvedText }));
    setAssistResult(null);
  };

  const undoSuggestion = () => {
    if (prevDescription === null) return;
    setF((prev) => ({ ...prev, description: prevDescription }));
    setPrevDescription(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (listening || voiceSessionRef.current) stopVoice();
    setLoading(true);
    setErr('');
    setDocErr('');
    const out = await fetchJson('/api/rti', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(f),
    });
    if (!out.ok) {
      setLoading(false);
      return setErr(out.error);
    }
    if (!out.data?.record) {
      setLoading(false);
      return setErr('Unexpected response from the server.');
    }

    const uploadedDocs = [];
    const failedDocs = [];

    if (attachments.length > 0) {
      setUploadingDocs(true);
      for (const file of attachments) {
        try {
          const fd = new FormData();
          fd.append('applicationId', out.data.record.id);
          fd.append('file', file);
          const upRes = await fetch('/api/documents/upload', {
            method: 'POST',
            body: fd,
          });
          const parsed = await parseUploadHttpResponse(upRes);
          if (!parsed.ok) {
            failedDocs.push({
              name: file.name,
              error: parsed.error || `Upload failed (HTTP ${upRes.status}).`,
            });
          } else {
            uploadedDocs.push(file.name);
          }
        } catch {
          failedDocs.push({
            name: file.name,
            error: 'Network error while uploading file.',
          });
        }
      }
      setUploadingDocs(false);
    }

    setLoading(false);
    setRes({ ...out.data, uploadedDocs, failedDocs });
  };

  if (res) {
    const dept = getDepartment(res.record.departmentId);
    const hasFailedDocs = Array.isArray(res.failedDocs) && res.failedDocs.length > 0;
    const uploadedCount = Array.isArray(res.uploadedDocs) ? res.uploadedDocs.length : 0;

    return (
      <div className="mx-auto max-w-2xl animate-fade-up">
        <Confetti />
        <div className="card glow-ring p-6 sm:p-8 text-center">
          <CheckCircle2 className="mx-auto text-emerald-500" size={60} />
          <h1 className="mt-3 text-2xl font-extrabold">Application submitted!</h1>
          <p className="text-slate-500">Save your tracking ID</p>
          <p className="gradient-text mx-auto mt-3 w-fit rounded-xl bg-indigo-50 px-6 py-3 text-2xl sm:text-3xl font-extrabold tracking-wider">{res.record.id}</p>

          <div className="mt-6 space-y-3 rounded-2xl bg-slate-50 p-5 text-left text-sm">
            <p className="flex items-center gap-2"><Brain size={16} className="text-indigo-600 shrink-0" /> AI routed your request to <b>{dept.emoji} {dept.name}</b> ({res.confidence}% confidence)</p>
            <p className="flex items-center gap-2"><Search size={16} className="text-indigo-600 shrink-0" /> {res.similarCount} similar past RTI record(s) found for the officer</p>
            <p className="flex items-center gap-2"><Info size={16} className="text-indigo-600 shrink-0" /> Reply due by <b>{fmtDate(res.record.dueDate)}</b> • Fee: ₹{res.record.fee}</p>
            {uploadedCount > 0 && (
              <p className="flex items-center gap-2 text-emerald-700"><Paperclip size={16} className="shrink-0" /> {uploadedCount} supporting document(s) attached successfully.</p>
            )}
          </div>

          {hasFailedDocs && (
            <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-left text-xs text-amber-950 space-y-2">
              <p className="font-bold flex items-center gap-2 text-amber-900">
                <AlertTriangle size={16} className="text-amber-600 shrink-0" />
                Application {res.record.id} was created, but {res.failedDocs.length} supporting document(s) failed to upload
              </p>
              <p className="text-amber-800">
                Do not re-submit this RTI form (your application is already recorded). Open your application page below to retry attaching the remaining document(s):
              </p>
              <ul className="list-disc pl-5 space-y-1 text-amber-900">
                {res.failedDocs.map((fd, idx) => (
                  <li key={idx}><b>{fd.name}:</b> {fd.error}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href={`/application/${res.record.id}`} className="btn-primary">{hasFailedDocs ? 'View application & retry upload' : 'View application'}</Link>
            <Link href="/dashboard" className="btn-ghost">Dashboard</Link>
          </div>
        </div>
      </div>
    );
  }

  const len = f.description.trim().length;
  const pct = Math.min(100, Math.round((len / 30) * 100));
  const dept = preview?.ready ? preview.department : null;

  return (
    <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-3">
      <form onSubmit={submit} className="card animate-fade-up space-y-5 p-8 lg:col-span-2">
        <div>
          <h1 className="text-2xl font-extrabold">File a new <span className="gradient-text">RTI application</span></h1>
          <p className="text-sm text-slate-500">Ask for specific, existing information held by a public authority.</p>
        </div>
        <div>
          <label className="label">Subject</label>
          <input className="input" required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="e.g. Status of repair work on city bypass road" />
        </div>
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="rti-description" className="label !mb-1">Information requested</label>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              {prevDescription !== null && (
                <button type="button" onClick={undoSuggestion} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                  <Undo2 size={12} /> Undo AI edit
                </button>
              )}
              <button
                type="button"
                onClick={requestWritingAssist}
                disabled={assistLoading || loading || len < 15}
                title={len < 15 ? 'Enter at least 15 characters first' : 'Get AI clarity and structure suggestions'}
                className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-700 transition hover:bg-violet-100 disabled:opacity-50"
              >
                <Wand2 size={13} /> {assistLoading ? 'Improving…' : 'Improve wording'}
              </button>
              <button
                type="button"
                onClick={toggleVoice}
                disabled={loading}
                aria-pressed={listening}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-50 ${listening ? 'animate-pulse-ring bg-rose-500 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
              >
                <Mic size={13} /> {listening ? 'Stop listening' : 'Speak'}
              </button>
            </div>
          </div>
          <textarea id="rti-description" className="input min-h-[180px]" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Describe exactly what records, documents or data you need, and the period they relate to…" />
          <div className="mt-2 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full transition-all duration-500 ${pct >= 100 ? 'bg-emerald-500' : 'bg-gradient-to-r from-orange-500 to-indigo-500'}`} style={{ width: `${pct}%` }} /></div>
            <span className="text-xs text-slate-400">{len} chars {pct >= 100 ? '✓' : '(min 30)'}</span>
          </div>

          {listening && (
            <p className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-800">
              <b>Listening…</b> Speak clearly into your microphone. Click &ldquo;Stop listening&rdquo; when finished.
              {interimVoice ? <span className="mt-1 block italic text-indigo-600">&ldquo;{interimVoice}&rdquo;</span> : null}
            </p>
          )}

          {voiceErr && (
            <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{voiceErr}</p>
          )}

          {assistError && (
            <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{assistError}</p>
          )}

          {assistResult && (
            <div className="mt-3 space-y-3 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-violet-900 flex items-center gap-1.5">
                  <Sparkles size={14} className="text-violet-600" /> AI Writing Assistant Suggestion
                </span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold uppercase text-violet-700">
                  {assistResult.engine === 'claude' ? 'Claude AI' : 'Structured Template'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600">
                Review carefully and fill any bracketed placeholders. Your original text stays unchanged until you click &ldquo;Use this wording&rdquo;.
              </p>
              <pre className="whitespace-pre-wrap rounded-xl border border-violet-100 bg-white p-3 font-sans text-xs leading-relaxed text-slate-800">{assistResult.improvedText}</pre>
              {Array.isArray(assistResult.suggestions) && assistResult.suggestions.length > 0 && (
                <ul className="list-disc pl-5 space-y-1 text-slate-700">
                  {assistResult.suggestions.map((tip, i) => <li key={i}>{tip}</li>)}
                </ul>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={applySuggestion} className="btn-primary !py-1.5 !px-3.5 text-xs">
                  Use this wording
                </button>
                <button type="button" onClick={() => setAssistResult(null)} className="btn-ghost !py-1.5 !px-3.5 text-xs">
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </div>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={f.bpl} onChange={(e) => setF({ ...f, bpl: e.target.checked })} /> I belong to a Below Poverty Line (BPL) family — fee exempted</label>
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4 accent-rose-600" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /> Concerns the life or liberty of a person (reply within 48 hours)</label>

        {/* Supporting Documents Attachment Picker */}
        <div className="space-y-2 border-t pt-4">
          <div className="flex items-center justify-between">
            <label htmlFor="rti-supporting-documents" className="label !mb-0 flex items-center gap-1.5 font-bold">
              <Paperclip size={14} className="text-slate-500" /> Supporting Documents (Optional)
            </label>
            <span className="text-xs text-slate-400">{attachments.length}/3 attached</span>
          </div>
          <p className="text-xs text-slate-500">
            Attach relevant proofs, previous correspondence, or official notices (PDF, JPG, PNG up to 5 MB each; max ~4.5 MB per file on serverless hosting).
          </p>

          <input
            ref={fileInputRef}
            id="rti-supporting-documents"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            multiple
            disabled={loading}
            onChange={handleFileChange}
            className="sr-only"
          />

          {attachments.length < 3 && (
            <button
              type="button"
              disabled={loading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-4 py-2.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100/50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Paperclip size={14} /> Add Attachment
            </button>
          )}

          {docErr && (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{docErr}</p>
          )}

          {attachments.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {attachments.map((file, idx) => (
                <div key={`${file.name}-${file.size}-${idx}`} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs border border-slate-200">
                  <div className="flex items-center gap-2 truncate">
                    <FileText size={14} className="text-indigo-600 shrink-0" />
                    <span className="truncate font-medium text-slate-700">{file.name}</span>
                    <span className="text-slate-400">({Math.max(1, Math.round(file.size / 1024))} KB)</span>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => removeAttachment(idx)}
                    className="text-slate-400 hover:text-rose-600 disabled:opacity-40"
                    title="Remove"
                    aria-label={`Remove ${file.name}`}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {uploadingDocs && (
            <p className="text-xs font-medium text-indigo-700">Uploading attached documents…</p>
          )}
        </div>

        {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <button className="btn-primary w-full !py-3" disabled={loading}><Send size={16} /> {loading ? (uploadingDocs ? 'Uploading attached documents…' : 'AI is analysing your request…') : `Submit (Fee ₹${f.bpl ? 0 : 10})`}</button>
      </form>

      <aside className="space-y-4">
        <div className="card glow-ring p-5">
          <h3 className="flex items-center gap-2 font-bold"><Sparkles size={16} className="text-violet-600" /> Live AI preview</h3>
          {!dept ? (
            <p className="mt-3 text-sm text-slate-500">Start describing your request — the AI will show the likely department as you type.</p>
          ) : (
            <div className={`mt-3 space-y-3 transition ${pLoading ? 'opacity-50' : ''}`}>
              <div className="flex items-center gap-3 rounded-xl bg-indigo-50 p-3">
                <span className="text-2xl">{dept.emoji}</span>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">Primary recommendation</p>
                  <p className="text-sm font-bold text-slate-900">{dept.name}</p>
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs"><span>Confidence</span><b>{preview.confidence}%</b></div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="animate-grow h-full rounded-full bg-gradient-to-r from-orange-500 to-green-600" style={{ width: `${preview.confidence}%` }} /></div>
              </div>
              {preview.explanation && (
                <p className="rounded-xl bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-600">{preview.explanation}</p>
              )}
              {Array.isArray(preview.alternatives) && preview.alternatives.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Alternative departments</p>
                  <div className="flex flex-wrap gap-1.5">
                    {preview.alternatives.map((alt) => (
                      <span key={alt.id} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700">
                        <span>{alt.emoji}</span>
                        <span className="font-medium">{alt.name}</span>
                        <span className="text-slate-400">({alt.confidence}%)</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {preview.exemptionFlag && <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800"><ShieldAlert size={15} className="shrink-0" /> May be partly exempt: {preview.exemptionFlag}</p>}
              <p className="text-xs font-semibold text-slate-600">{preview.similar?.length || 0} similar past RTI(s) found</p>
            </div>
          )}
        </div>
        <div className="card p-5">
          <h3 className="font-bold">Quick examples</h3>
          <div className="mt-3 space-y-2">
            {EXAMPLES.map((x) => (
              <button key={x.s} type="button" onClick={() => setF({ ...f, subject: x.s, description: x.d })} className="w-full rounded-xl border border-slate-200 bg-white p-3 text-left text-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-indigo-50">{x.s}</button>
            ))}
          </div>
        </div>
        <div className="card p-5 text-sm text-slate-600">
          <h3 className="flex items-center gap-2 font-bold text-slate-800"><Lightbulb size={16} className="text-amber-500" /> Tips</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Ask for records, not opinions.</li>
            <li>Mention dates, places and scheme names.</li>
            <li>Avoid personal data of third parties.</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
