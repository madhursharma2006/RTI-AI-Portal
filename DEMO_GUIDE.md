# RTI·AI Portal — Project Demo & Viva Guide

## 1. Application Overview
**RTI·AI Portal** is a full-stack Right to Information (RTI Act, 2005) web platform built to streamline how citizens request public records and how Public Information Officers (PIOs) triage, draft, and issue compliant responses within statutory deadlines (30 days standard, 48 hours for life/liberty).

## 2. Main Features
- **Role-Based Access**: Separate citizen and department-officer (`PIO`) experiences guarded by signed `HttpOnly` JWT cookies and middleware (`proxy.js`).
- **AI-Assisted RTI Filing**:
  - Live department recommendation preview with plain-language keyword explanation and alternative department suggestions.
  - Opt-in **AI Writing Assistant** that structures requests under Section 6(1) without inventing facts, with explicit apply/undo controls.
  - Voice-to-text input (Web Speech API in supported browsers), BPL fee waiver (`₹0` vs `₹10`), and life/liberty 48-hour urgency escalation.
- **Supporting Documents**: Upload up to 3 attachments (PDF, JPEG, PNG; max 5 MB) validated by magic-byte inspection and served with `nosniff`/CSP sandbox isolation.
- **Officer Review Console**: Department-scoped queue with AI insights, Section 8 exemption alerts, semantic precedent search, editable draft generation/regeneration, approve/reject decisions, and Section 6(3) department transfer.
- **Notifications & Deadlines**: Automatic notifications on filing, response, rejection, transfer, First Appeal filing, and approaching/overdue statutory deadlines.
- **First Appeal Workflow (Section 19(1))**: Eligibility-checked appeal submission for responded, rejected, or overdue applications, with appeal timeline tracking.
- **PDF Export, Print & Multilingual UI**: Pure-JS PDF 1.4 receipt/response downloads, print-friendly CSS (`@media print`), 11 Indian languages synced per account, and public archive search.

## 3. Technology Stack
- **Frontend**: Next.js 16 (App Router), React 19, Tailwind CSS, Lucide Icons
- **Backend / API**: Next.js Route Handlers (`app/api/**`), Node.js ESM (`"type": "module"`)
- **Database**: PostgreSQL 18.6 + Prisma ORM 7.10.1 (`@prisma/adapter-pg` + `pg.Pool`)
- **Auth & Security**: `jose` HS256 JWTs, `bcryptjs` password hashing, fixed-window rate limiting, strict input validation & magic-byte upload checks
- **AI Integration**: Anthropic Claude SDK (`@anthropic-ai/sdk`) with bounded timeouts/retries and deterministic rule/TF-IDF/template fallbacks

## 4. Database Architecture
PostgreSQL is the single runtime source of truth across 11 relational models:
- `Department` (13 departments) ↔ `User` (citizens, officers, `u_archive` sentinel)
- `RtiApplication` ↔ `AiAnalysis` (1:1), `TimelineEvent` (1:N), `SimilarReference` (precedents), `SupportingDocument` (1:N), `Notification` (1:N), `FirstAppeal` (1:1) ↔ `AppealTimelineEvent` (1:N)
- `RtiSequence` (atomic per-year `RTI-YYYY-NNNN` counter using SQL `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`)

## 5. Key Workflows
1. **Citizen Filing**: `/submit` → live `/api/analyze` preview + `/api/ai/writing-assistant` → `POST /api/rti` (AI runs outside DB transaction, then atomic insert + sequence + notification) → `/api/documents/upload`.
2. **Officer Review**: `/dashboard` → `/application/[id]` → `PATCH /api/rti/[id]` with `SELECT ... FOR UPDATE` row lock (save draft, regenerate draft, approve, reject, or Section 6(3) transfer).
3. **PDF / Tracking / Archive**: `/track` (sanitized public milestones via `/api/track`), `/archive` (semantic search via `/api/search`), `/api/pdf/application/[id]` & `/api/pdf/response/[id]`.
4. **First Appeal**: `/application/[id]` → eligibility check → `/application/[id]/appeal` → `POST /api/appeals` → `/appeals/[id]`.

## 6. Suggested 5–7 Minute Demo Sequence
1. **0:00–1:00 — Landing & Public Features (`/`, `/archive`, `/track`)**: Show live AI triage demo card (`LiveDemo`) with explanation & alternative departments, search the Public Archive by RTI ID/topic, and track a sample ID publicly.
2. **1:00–2:30 — Citizen Login & Smart RTI Filing (`/login`, `/submit`)**: Sign in using the local dev Citizen Demo preset (`ENABLE_DEMO_ACCOUNTS` enabled in dev), enter a request, demonstrate **Improve wording** (Writing Assistant + Undo), attach a sample PDF, and submit to obtain `RTI-YYYY-NNNN`.
3. **2:30–4:00 — Officer Triage & Response (`/dashboard`, `/application/[id]`)**: Sign in as the matching department Officer Demo preset, open the new application, highlight AI confidence, keywords, exemption flags, similar precedents, and click **Approve & send**.
4. **4:00–5:30 — Citizen Notifications, PDF Export, Print & First Appeal**: Switch back to the citizen account, check the unread notification bell (`/notifications`), open the responded RTI (`/application/[id]`), download **Application PDF** & **Response PDF**, trigger **Print** preview, and open **File First Appeal** (`/application/[id]/appeal`) to submit and inspect the appeal timeline (`/appeals/[id]`).
5. **5:30–6:30 — Profile, Language Switching & Health Check (`/profile`, `/api/health`)**: Switch language (e.g., English → Hindi), save profile details, and show `/api/health` confirming live PostgreSQL connectivity.

## 7. Viva / Presentation Talking Points
- **AI Safety ("Human-in-the-Loop")**: AI never sends responses automatically and never fabricates facts; officers must review `[Officer: ...]` placeholders, and citizens approve every Writing Assistant suggestion before replacing their text.
- **Resilience & Zero Lock Contention**: Slow Anthropic API calls execute strictly outside PostgreSQL transactions (`lib/rti-service.js`); when `ANTHROPIC_API_KEY` is absent or times out, deterministic rule-based triage, TF-IDF semantic search, and structured templates keep the portal 100% operational.
- **Concurrency & Integrity**: Year-specific `RtiSequence` upsert prevents duplicate IDs under concurrent filings; `SELECT ... FOR UPDATE` locks prevent race conditions on officer decisions and document attachment caps; database `CHECK` constraints enforce status/department invariants.
- **Security & Privacy**: `citizenView()` strips internal officer drafts and AI internals from citizen/appeal responses; `sanitizePublicTimeline()` redacts rejection reasons and officer names on public tracking; magic-byte checks + `nosniff` + CSP sandbox protect document downloads.

## 8. Known Limitations
- Live Claude outputs require `ANTHROPIC_API_KEY`; without it, deterministic fallbacks are used.
- Rate limiting is in-memory per Node.js process (`lib/rate-limit.js`), and uploaded documents are stored on local disk (`uploads/documents/`).
- Built-in Helvetica PDF generation handles Latin/ASCII characters cleanly; non-Latin Unicode scripts render natively in browser print view (`window.print()`) rather than downloaded PDF bytes.
- Officer-side disposal UI for submitted First Appeals is left for future administrative workflow expansion.
