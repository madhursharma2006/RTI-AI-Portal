# RTI·AI Portal

AI-assisted Right to Information (RTI Act, 2005) portal built with **Next.js 16 (App Router)**, **React 19**, **Tailwind CSS**, **PostgreSQL**, and **Prisma ORM 7**. Citizens can file RTI applications with an AI Writing Assistant and live department recommendations, upload supporting documents, track statutory deadlines and notifications, download PDFs or print certified copies, search the public archive, and file Section 19(1) First Appeals. Public Information Officers (PIOs) review AI triage insights, edit or regenerate formal drafts, approve/reject applications, and transfer requests under Section 6(3).

> **Project Status — Production Ready (PostgreSQL + Citizen Features Complete)**
> Runtime persistence uses **PostgreSQL** exclusively via **Prisma ORM 7** (`@prisma/adapter-pg` + bounded `pg.Pool`) with database-level `CHECK` constraints, `SELECT ... FOR UPDATE` concurrency locking, atomic `RtiSequence` allocation, and verified end-to-end tests.

---

## Requirements

- **Node.js** `>= 20.9.0` (verified locally on `v24.13.0`)
- **npm** (`11.6.2` or compatible)
- **PostgreSQL** `18.x` (verified locally on PostgreSQL `18.6`)

---

## Core Capabilities

### Citizen Workflows
- **Authentication & Route Protection**: Citizen registration, login, logout, HS256 `HttpOnly` JWT sessions (`rti_session`), and middleware/API isolation (`proxy.js`, `lib/auth.js`, `lib/session.js`).
- **Smart RTI Filing (`/submit`)**: Live department recommendation preview with citizen-friendly explanations and alternative departments, opt-in **AI Writing Assistant** (non-destructive review + Undo), voice dictation, BPL fee exemption, life/liberty 48-hour urgency, and multi-file attachment handling with partial failure warnings.
- **Citizen Dashboard (`/dashboard`) & Tracking (`/track`, `/application/[id]`)**: Search/sort applications, view statutory countdowns/timelines, attach additional supporting documents (up to 3 PDF/JPEG/PNG files, max 5 MB each, verified via magic bytes), and download **Application / Response PDFs** or print cleanly (`@media print`).
- **First Appeals (`/application/[id]/appeal`, `/appeals`, `/appeals/[id]`)**: Section 19(1) eligibility enforcement (responded, rejected, or overdue), statutory grounds validation, timeline tracking, and duplicate-appeal protection.
- **Notifications (`/notifications`)**: Automatic submission, status-change, Section 6(3) transfer, appeal, and debounced deadline-warning notifications with unread badge counts.
- **Profile & Multilingual UI (`/profile`)**: Profile management (`name`, `phone`, `address`) and 11-language UI support (`en`, `hi`, `pa`, `bn`, `mr`, `gu`, `ta`, `te`, `kn`, `ml`, `or`) synced per authenticated account.
- **Public Archive (`/archive`)**: Semantic TF-IDF + exact/prefix ID + department search across responded RTI precedents without exposing private applicant/officer internals.

### Officer (PIO) Console
- Department-scoped dashboard (`/dashboard`) with `pending`, `urgent`, `overdue`, and `closed` filters.
- AI triage insights (confidence, keywords, Section 8 exemption flags, similar past RTIs), editable AI response draft, draft regeneration, approve/reject with reasons, and Section 6(3) inter-department transfers.

---

## Database & Application Architecture

### Core Stack
- **Primary Database**: PostgreSQL (`rti_ai_portal` locally) managed with Prisma ORM `7.10.1` and `@prisma/adapter-pg` (`pg.Pool`).
- **Schema & Client**: [prisma/schema.prisma](file:///e:/RTI-AI-Portal/prisma/schema.prisma) generates the Node ESM client to `generated/prisma/`; connection settings live in [prisma.config.ts](file:///e:/RTI-AI-Portal/prisma.config.ts) and [lib/prisma.js](file:///e:/RTI-AI-Portal/lib/prisma.js).
- **Entities**:
  - `Department` — 13 statutory departments (`health`, `education`, `works`, `municipal`, `water`, `power`, `police`, `revenue`, `transport`, `food`, `welfare`, `agri`, `finance`).
  - `User` — Citizens, department-assigned officers (`UserRole`), profile/language fields, and non-loginable `u_archive` (`isSystemArchive = true`).
  - `RtiApplication` — Application metadata, status (`under_review`, `responded`, `rejected`), statutory `dueDate`, fee/urgency flags, draft, and official decision.
  - `AiAnalysis`, `TimelineEvent`, `SimilarReference`, `RtiSequence` — 1:1 triage analysis, ordered immutable milestones, precedent links, and atomic `RTI-YYYY-NNNN` sequence allocation.
  - `Notification` — Per-user status, transfer, appeal, and deadline alerts.
  - `SupportingDocument` — Metadata & local storage paths (`uploads/documents/`) for PDF/JPEG/PNG attachments.
  - `FirstAppeal`, `AppealTimelineEvent` — 1:1 Section 19(1) appeals and ordered appeal timeline events.

### Persistence & Request Flow
```text
Pages & Client Forms (app/, components/)
  └─▶ Proxy Route Guard (proxy.js) & API Route Handlers (app/api/**)
        └─▶ Rate Limiting, Validation & Auth (lib/rate-limit.js, lib/validation.js, lib/auth.js)
        └─▶ Domain & AI Services (lib/rti-service.js, lib/ai.js, lib/appeals.js, lib/pdf.js, lib/documents.js)
              [External AI calls execute strictly outside DB transactions with timeouts & rule fallbacks]
        └─▶ PostgreSQL Repository & Prisma/pg.Pool (lib/pg-repo.js, lib/prisma.js, lib/pg-errors.js)
              └─▶ PostgreSQL Database (STRICT: sanitized errors, zero JSON runtime fallback)
```

### API Endpoints
- **Health**: `GET /api/health`
- **Auth & Profile**: `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET / PATCH /api/profile`
- **RTI Workflows**: `GET / POST /api/rti`, `GET / PATCH /api/rti/[id]`, `GET /api/track`, `GET /api/search`
- **AI Assistance**: `POST /api/analyze`, `POST /api/ai/writing-assistant`
- **Appeals, Docs, Notifications, PDF**: `GET / POST /api/appeals`, `GET /api/appeals/[id]`, `POST /api/documents/upload`, `GET /api/documents/[id]`, `GET / PATCH /api/notifications`, `GET /api/notifications/unread-count`, `GET /api/pdf/application/[id]`, `GET /api/pdf/response/[id]`

### Legacy `data/db.json` Role
- [data/db.json](file:///e:/RTI-AI-Portal/data/db.json) is **never read or written during Next.js runtime request handling**, and there is **no JSON fallback** on database outages. It is retained solely for idempotent one-time seeding via [scripts/migrate-json-to-postgres.mjs](file:///e:/RTI-AI-Portal/scripts/migrate-json-to-postgres.mjs) and disposable test databases.

---

## Local Setup & Commands

1. **Install dependencies and generate Prisma Client:**
   ```bash
   npm ci
   npx prisma generate
   ```

2. **Configure environment variables:**
   Copy [.env.example](file:///e:/RTI-AI-Portal/.env.example) to `.env` (never commit `.env` or real secrets).

3. **Apply migrations safely (non-destructive):**
   > **Warning:** Never run `prisma migrate reset` or drop tables on an existing database.
   ```bash
   npx prisma migrate status
   npx prisma migrate deploy
   ```

4. **Optional one-time baseline seed/import (idempotent):**
   ```bash
   npm run db:migrate-json
   ```

5. **Run development server:**
   ```bash
   npm run dev
   ```

---

## Environment Variables

| Variable | Required? | Default / Bounds | Purpose |
|---|---|---|---|
| `DATABASE_URL` | **Required** | — | PostgreSQL connection string for Prisma & `pg.Pool`. |
| `PG_POOL_MAX` | Optional | `10` (`1`–`50`) | Max pooled connections in [lib/prisma.js](file:///e:/RTI-AI-Portal/lib/prisma.js). |
| `PG_IDLE_TIMEOUT_MS` | Optional | `30000` (`1000`–`300000`) | Idle pool client release timeout (ms). |
| `PG_CONNECT_TIMEOUT_MS` | Optional | `5000` (`500`–`60000`) | Connection/checkout timeout (ms). |
| `JWT_SECRET` | **Required in prod** (`>= 32` chars) | Dev fallback only outside prod | HS256 signing & verification key for `rti_session` cookies ([lib/jwt.js](file:///e:/RTI-AI-Portal/lib/jwt.js)). |
| `ANTHROPIC_API_KEY` | Optional | Rules/template fallback | Enables Anthropic Claude for triage, officer drafts, and writing assistant ([lib/ai.js](file:///e:/RTI-AI-Portal/lib/ai.js)). |
| `ANTHROPIC_MODEL` | Optional | `claude-sonnet-5-5` | Claude model ID used when `ANTHROPIC_API_KEY` is configured. |
| `ANTHROPIC_TIMEOUT_MS` | Optional | `12000` (`1000`–`30000`) | External AI request timeout (ms). |
| `ANTHROPIC_MAX_RETRIES` | Optional | `1` (`0`–`2`) | Anthropic SDK retry limit. |
| `ENABLE_DEMO_ACCOUNTS` | Optional | Enabled in dev; **disabled in prod** | Must remain `false` in public production; `true` only for controlled demos. |
| `TRUST_PROXY_HOPS` | Optional | `0` (`X-Forwarded-For` ignored) | Set to `1` (or exact proxy hop count `0`–`10`) behind Nginx/ALB/Cloudflare for IP rate limiting. |

---

## Testing & Verification

```bash
# 1. Prisma schema & migration status
npx prisma validate
npx prisma migrate status

# 2. Offline unit & security suite (skips live PG tests)
node --test tests/*.test.mjs

# 3. Full suite including isolated disposable-DB PostgreSQL & HTTP tests
# PowerShell:
$env:PG_LIVE_TEST='1'; node --test tests/*.test.mjs
# Bash:
PG_LIVE_TEST=1 node --test tests/*.test.mjs

# 4. Production build
npm run build
```

---

## Deployment Checklist

1. **Provision PostgreSQL 18+** (managed instance or container) and set `DATABASE_URL`.
2. **Set required production environment variables:**
   - `NODE_ENV=production`
   - `DATABASE_URL`
   - `JWT_SECRET` (random `>= 32` chars; fail-closed if missing/short)
   - `ENABLE_DEMO_ACCOUNTS=false` (unless hosting a private controlled demo)
   - `TRUST_PROXY_HOPS=1` (if running behind a reverse proxy/load balancer)
   - Optional `ANTHROPIC_API_KEY` for live Claude AI features
3. **Run build & non-destructive migrations on deploy:**
   ```bash
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run build
   npm run start
   ```
4. **Configure persistent storage:** Mount a persistent volume at `/app/uploads` (used by `uploads/documents/` for supporting documents), or ensure single-node disk persistence across restarts.
5. **Verify health check:** Probe `GET /api/health` and confirm HTTP `200` with `{"status":"ok","database":"connected",...}`.

---

## Known Limitations & External Dependencies

- **Anthropic AI API:** Requires a valid `ANTHROPIC_API_KEY` with active quota for live Claude responses; when unset or failing, triage, drafting, and writing assistance fall back cleanly to built-in rules and templates.
- **Rate Limiting:** [lib/rate-limit.js](file:///e:/RTI-AI-Portal/lib/rate-limit.js) uses in-memory fixed-window buckets (`MAX_BUCKETS = 5000`) suitable for a single Node.js instance; multi-instance deployments should add Redis or edge/WAF rate limiting.
- **Document Storage:** Supporting documents are stored on local disk (`uploads/documents/`), requiring a single server or shared persistent volume rather than stateless ephemeral containers.
- **PDF Character Set:** [lib/pdf.js](file:///e:/RTI-AI-Portal/lib/pdf.js) uses built-in PDF 1.4 Type1 Helvetica (`WinAnsiEncoding`), so non-Latin scripts in dynamic application text are sanitized to spaces in downloaded PDFs (while web print preview renders all scripts natively).
- **First Appeal Officer Disposal:** Citizens can file and track Section 19(1) appeals and assigned-department officers can inspect them via `/api/appeals/[id]`, while an officer-facing First Appellate Authority disposal UI is scoped for future enhancement.
- **Fonts:** [app/layout.js](file:///e:/RTI-AI-Portal/app/layout.js) bundles local `GeistVF.woff` / `GeistMonoVF.woff` fonts for offline-safe builds.
