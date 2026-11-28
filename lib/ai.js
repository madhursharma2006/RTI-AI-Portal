import Anthropic from '@anthropic-ai/sdk';
import { DEPARTMENTS } from './departments.js';
import { redactSensitiveText } from './pg-errors.js';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_AI_TIMEOUT_MS = 12000;
export const DEFAULT_AI_MAX_RETRIES = 1;

const ANT_KEY_RE = /\bsk-ant-[A-Za-z0-9\-_]+/gi;

function parseBoundedIntEnv(rawValue, fallback, min, max) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return fallback;
  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function getAiTimeoutMs() {
  return parseBoundedIntEnv(process.env.ANTHROPIC_TIMEOUT_MS, DEFAULT_AI_TIMEOUT_MS, 1000, 30000);
}

export function getAiMaxRetries() {
  return parseBoundedIntEnv(process.env.ANTHROPIC_MAX_RETRIES, DEFAULT_AI_MAX_RETRIES, 0, 2);
}

export function sanitizeAiError(err) {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : 'Unknown AI error';
  return redactSensitiveText(raw.replace(ANT_KEY_RE, 'sk-ant-[REDACTED]'));
}

function getApiKey() {
  return typeof process.env.ANTHROPIC_API_KEY === 'string'
    ? process.env.ANTHROPIC_API_KEY.trim()
    : '';
}

export function isAiConfigured() {
  return getApiKey().length > 0;
}

export function getAnthropicModel() {
  const configured = process.env.ANTHROPIC_MODEL;
  return typeof configured === 'string' && configured.trim().length > 0
    ? configured.trim()
    : DEFAULT_ANTHROPIC_MODEL;
}

async function ask(system, user, max = 1500, { createClient, timeoutMs, maxRetries } = {}) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('Anthropic API key is not configured.');
  }

  const effectiveTimeout =
    Number.isInteger(timeoutMs) && timeoutMs > 0
      ? Math.min(30000, Math.max(10, timeoutMs))
      : getAiTimeoutMs();
  const effectiveRetries =
    Number.isInteger(maxRetries) && maxRetries >= 0
      ? Math.min(2, maxRetries)
      : getAiMaxRetries();

  const clientFactory = typeof createClient === 'function' ? createClient : (opts) => new Anthropic(opts);
  const client = clientFactory({
    apiKey,
    timeout: effectiveTimeout,
    maxRetries: effectiveRetries,
  });

  const controller = new AbortController();
  const hardCapMs = effectiveTimeout * (effectiveRetries + 1) + 50;
  let timerId = null;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const timeoutErr = new Error(`Anthropic request timed out after ${effectiveTimeout}ms.`);
      timeoutErr.name = 'AbortError';
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, hardCapMs);
  });

  try {
    const reqPromise = client.messages.create(
      {
        model: getAnthropicModel(),
        max_tokens: max,
        system,
        messages: [{ role: 'user', content: user }],
      },
      { signal: controller.signal, timeout: effectiveTimeout }
    );
    const res = await Promise.race([reqPromise, timeoutPromise]);
    const blocks = Array.isArray(res?.content) ? res.content : [];
    return blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

const EXEMPT = [
  [/national security|defen[cs]e secret|nuclear/i, 'Section 8(1)(a) – prejudicial to sovereignty/security'],
  [/cabinet (papers|notes)/i, 'Section 8(1)(i) – Cabinet papers'],
  [/trade secret|commercial confidence/i, 'Section 8(1)(d) – commercial confidence'],
  [/personal (information|details)|medical record of|bank (account|details)/i, 'Section 8(1)(j) – personal information'],
  [/ongoing investigation|under investigation/i, 'Section 8(1)(h) – impedes investigation'],
];

export function ruleBasedAnalyze({ subject, description }) {
  const text = `${subject} ${description}`.toLowerCase();
  const scored = DEPARTMENTS.map((d) => ({ d, s: d.keywords.reduce((a, k) => a + (text.includes(k) ? 1 : 0), 0) })).sort((a, b) => b.s - a.s);
  const total = scored.reduce((a, x) => a + x.s, 0);
  const top = scored[0];
  const confidence = total ? Math.min(95, Math.round((top.s / total) * 100) + 15) : 25;
  const matched = top.d.keywords.filter((k) => text.includes(k)).slice(0, 6);
  const ex = EXEMPT.find(([re]) => re.test(text));
  return {
    departmentId: top.s ? top.d.id : 'finance',
    category: top.s ? top.d.name : 'General Administration',
    priority: /life|liberty|arrest|custody|detention|emergency/i.test(text) ? 'urgent' : 'normal',
    summary: `Request for information regarding: ${subject}`.slice(0, 200),
    keywords: matched,
    confidence,
    exemptionFlag: ex ? ex[1] : null,
    isValidRequest: !/^\s*(why|should|whether)\b/i.test(subject),
    engine: 'rules',
  };
}

const VALID_PRIORITIES = new Set(['normal', 'urgent']);

const boundedText = (val, max) =>
  typeof val === 'string' && val.trim().length > 0 ? val.trim().slice(0, max) : null;

const sanitizeKeywords = (list) =>
  Array.isArray(list)
    ? list.map((k) => boundedText(k, 40)).filter(Boolean).slice(0, 6)
    : null;

const clampConfidence = (val, fallbackVal) =>
  typeof val === 'number' && Number.isFinite(val)
    ? Math.min(100, Math.max(0, Math.round(val)))
    : fallbackVal;

/**
 * Validate and normalize parsed LLM triage output against the RTI AI schema,
 * falling back to safe rule-based values for any missing or malformed fields.
 */
export function normalizeAiAnalysis(raw, fallback) {
  const base = {
    departmentId: DEPARTMENTS.some((d) => d.id === fallback?.departmentId) ? fallback.departmentId : 'finance',
    category: boundedText(fallback?.category, 100) || 'General Administration',
    priority: VALID_PRIORITIES.has(fallback?.priority) ? fallback.priority : 'normal',
    summary: boundedText(fallback?.summary, 300) || 'RTI information request',
    keywords: sanitizeKeywords(fallback?.keywords) || [],
    confidence: clampConfidence(fallback?.confidence, 25),
    exemptionFlag: boundedText(fallback?.exemptionFlag, 200),
    isValidRequest: typeof fallback?.isValidRequest === 'boolean' ? fallback.isValidRequest : true,
    engine: typeof fallback?.engine === 'string' ? fallback.engine : 'rules',
  };

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  if (typeof raw.departmentId !== 'string' || !DEPARTMENTS.some((d) => d.id === raw.departmentId)) {
    return base;
  }

  let exemptionFlag = base.exemptionFlag;
  if (raw.exemptionFlag === null) {
    exemptionFlag = null;
  } else if (typeof raw.exemptionFlag === 'string') {
    exemptionFlag = boundedText(raw.exemptionFlag, 200);
  }

  return {
    departmentId: raw.departmentId,
    category: boundedText(raw.category, 100) || base.category,
    priority: VALID_PRIORITIES.has(raw.priority) ? raw.priority : base.priority,
    summary: boundedText(raw.summary, 300) || base.summary,
    keywords: sanitizeKeywords(raw.keywords) ?? base.keywords,
    confidence: clampConfidence(raw.confidence, base.confidence),
    exemptionFlag,
    isValidRequest: typeof raw.isValidRequest === 'boolean' ? raw.isValidRequest : base.isValidRequest,
    engine: 'claude',
  };
}

export async function analyzeRTI({ subject, description }, aiOptions = {}) {
  const fallback = ruleBasedAnalyze({ subject, description });
  if (!isAiConfigured()) return fallback;
  try {
    const system = `You are an RTI (Right to Information Act 2005, India) triage assistant. Classify the request.
Departments: ${DEPARTMENTS.map((d) => `${d.id} = ${d.name}`).join('; ')}.
Return ONLY a JSON object with keys: departmentId (one of the ids), category (short string), priority ("normal" or "urgent" – urgent only if life/liberty), summary (one sentence), keywords (array, max 6), confidence (0-100 integer), exemptionFlag (null or string like "Section 8(1)(j) – personal information"), isValidRequest (boolean; false if it asks for opinions/hypotheticals instead of existing information).`;
    const txt = await ask(system, `Subject: ${subject}\nDescription: ${description}`, 600, aiOptions);
    const match = typeof txt === 'string' ? txt.match(/\{[\s\S]*\}/) : null;
    if (!match) return fallback;
    const parsed = JSON.parse(match[0]);
    return normalizeAiAnalysis(parsed, fallback);
  } catch (e) {
    console.error('AI analyze failed, using rules:', sanitizeAiError(e));
    return fallback;
  }
}

function templateDraft({ rti, department, similar }) {
  const date = new Date(rti.createdAt).toLocaleDateString('en-IN');
  const lines = [
    `To,`,
    `${rti.applicantName}`,
    ``,
    `Subject: Reply to RTI Application No. ${rti.id} dated ${date} – ${rti.subject}`,
    ``,
    `Sir/Madam,`,
    ``,
    `This refers to your application under Section 6(1) of the Right to Information Act, 2005, received in the ${department.name} Department on ${date}.`,
    ``,
    `Point-wise information:`,
    `[Officer: insert the requested information / list enclosed annexures here]`,
    ``,
  ];
  if (similar.length) {
    lines.push('--- Precedent for officer guidance (delete before sending) ---');
    similar.slice(0, 2).forEach((h) =>
      lines.push(`• ${h.record.id} (${h.record.subject}): ${h.record.finalResponse.slice(0, 220)}…`)
    );
    lines.push('---------------------------------------------------------------', '');
  }
  if (rti.ai?.exemptionFlag) {
    lines.push(`Note: Part of the requested information may be exempt – ${rti.ai.exemptionFlag}. [Officer to confirm and cite reasons.]`, '');
  }
  lines.push(
    `If you are not satisfied with this reply, you may file a first appeal under Section 19(1) of the RTI Act, 2005 before the First Appellate Authority of this department within 30 days of receipt of this reply.`,
    ``,
    `Yours faithfully,`,
    `Public Information Officer`,
    `${department.name}`
  );
  return lines.join('\n');
}

export async function generateDraft({ rti, department, similar = [] }, aiOptions = {}) {
  if (!isAiConfigured()) return templateDraft({ rti, department, similar });
  try {
    const system = `You draft replies for a Public Information Officer (PIO) under India's RTI Act 2005. Write a formal, polite letter. Do NOT invent facts, numbers, names or dates; use "[Officer to fill: …]" placeholders wherever actual data is needed. Cite relevant sections (e.g. 7(1), 8(1)(x), 6(3), 19(1)) only when applicable. Mention the first-appeal right under Section 19(1). Use earlier responses only as style/precedent guidance. Output the letter text only.`;
    const prec = similar.slice(0, 3).map((h) => `Earlier request (${h.record.id}): ${h.record.subject}\nEarlier reply: ${h.record.finalResponse}`).join('\n\n') || 'None';
    const user = `Department: ${department.name}\nRTI No.: ${rti.id}\nApplicant: ${rti.applicantName}\nDate received: ${new Date(rti.createdAt).toLocaleDateString('en-IN')}\nSubject: ${rti.subject}\nDescription: ${rti.description}\nAI exemption flag: ${rti.ai?.exemptionFlag || 'none'}\n\nPrecedents:\n${prec}`;
    const text = (await ask(system, user, 1500, aiOptions)).trim();
    return text || templateDraft({ rti, department, similar });
  } catch (e) {
    console.error('AI draft failed, using template:', sanitizeAiError(e));
    return templateDraft({ rti, department, similar });
  }
}
