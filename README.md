# RTI·AI Portal

AI-assisted Right to Information (RTI Act, 2005) portal built with **Next.js 16 (App Router)**, **React 19**, and **Tailwind CSS**. Citizens can submit, track, and search RTI requests; Public Information Officers (PIOs) can review AI-assisted triage insights, edit or regenerate formal response drafts, approve/reject requests, and transfer applications under Section 6(3).

> **Important Notice — Phase 1 Stabilization Status**
> Phase 1 security and reliability hardening is complete, but the application still relies on single-process JSON file storage ([data/db.json](data/db.json)) and in-memory rate limiting. It is **not approved for multi-instance, serverless, or public production deployment** until Phase 2 (Database & Distributed Infrastructure) is completed.

---

## Requirements

- **Node.js** `>= 20.9.0` (verified locally on `v24.13.0`)
- **npm** (`11.6.2` or compatible)

---

## Installation & Local Setup

1. **Install locked dependencies:**

   ```bash
   npm ci
   ```

2. **Create local environment configuration:**

   Copy `.env.example` to `.env.local` (never commit `.env` or `.env.*` files containing secrets):

   ```bash
   cp .env.example .env.local
   ```

3. **Run the development server:**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Environment Variables

| Variable | Required? | Default / Fallback | Purpose |
|---|---|---|---|
| `JWT_SECRET` | **Required in production** (`>= 32` chars); optional in dev | Dev fallback only when `NODE_ENV !== 'production'` | HS256 signing & verification key for `rti_session` cookies ([lib/jwt.js](lib/jwt.js)). |
| `ANTHROPIC_API_KEY` | Optional | Falls back to rule-based triage & templates | Enables Anthropic Claude API calls in [lib/ai.js](lib/ai.js). Whitespace-only values are ignored. |
| `ANTHROPIC_MODEL` | Optional | `claude-sonnet-5-5` | Claude model identifier passed to the Anthropic Messages API when `ANTHROPIC_API_KEY` is set. |
| `ENABLE_DEMO_ACCOUNTS` | Optional | Enabled in dev; **disabled in production** | Explicit opt-in (`true`) to enable seeded demo accounts in production for controlled demos only. **Never enable on public production deployments.** |
| `TRUST_PROXY_HOPS` | Optional | `0` (`X-Forwarded-For` ignored) | Number of trusted reverse proxies in front of Node.js (`0`–`10`). Keep `0` when directly exposed; set e.g. `1` behind a single trusted proxy so rate limiting reads the rightmost proxy-appended IP (`TRUST_PROXY=true` defaults to `1`). |

### Generating a Safe `JWT_SECRET`

Use a cryptographically random value of at least 32 characters (64 hex characters recommended):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Or with OpenSSL:

```bash
openssl rand -base64 32
```

### AI Fallback Behavior (`ANTHROPIC_API_KEY` Absent or Blank)

- When `ANTHROPIC_API_KEY` is unset or whitespace-only, **no Anthropic SDK calls are made**.
- Triage (`analyzeRTI`) uses deterministic keyword/exemption rules (`ruleBasedAnalyze`) paired with TF-IDF precedent search ([lib/semantic.js](lib/semantic.js)).
- Officer reply drafting (`generateDraft`) produces a structured RTI Act 2005 letter template with `[Officer: ...]` placeholders and precedent guidance (`templateDraft`).

---

## Production Configuration Requirements

When running in production (`NODE_ENV=production` / `npm run build` + `npm run start`):

- `JWT_SECRET` **must** be set and at least **32 characters** long; otherwise authentication proxy guards (`proxy.js`) and session endpoints fail closed (`500`).
- Session cookies automatically enforce the `Secure` flag in production ([lib/auth.js](lib/auth.js)), so serve production traffic over **HTTPS**.
- Configure `TRUST_PROXY_HOPS` accurately if running behind Nginx, an ALB, or a CDN; keep `TRUST_PROXY_HOPS=0` when directly exposed.
- Do **not** deploy publicly with seeded demo accounts enabled, local JSON storage, or single-process rate limiting (see warnings below).

---

## Security & Architecture Warnings

- **Seeded Demo Accounts Protection**: Seeded citizen and department PIO demo accounts are enabled in local development (`NODE_ENV !== 'production'`), and **disabled by default in production** across seeding (`lib/db.js`), login (`app/api/auth/login/route.js`), session checks (`lib/auth.js`, `proxy.js`), and UI pages (`app/page.js`, `app/login/page.js`). Reserved demo email addresses are also blocked from registration (`app/api/auth/register/route.js`). Setting `ENABLE_DEMO_ACCOUNTS=true` opts in for controlled private demos only and **must never be enabled on a publicly accessible production deployment**. Legacy demo entries in `data/db.json` remain blocked in production unless opted in.
- **Current Storage Limitations**: Application data is currently stored in a local JSON file ([data/db.json](data/db.json)) via [lib/db.js](lib/db.js). Mutations use an in-process async mutex (`mutateDB`) and atomic temp-file writes (`writeJsonAtomic`) to prevent partial writes and overlapping updates within a **single Node.js process**, but JSON storage is **not safe for multi-instance or serverless deployments** and is scheduled for replacement in Phase 2 (Database Foundation).
- **Rate Limiting Limitations & Proxy Trust**: Auth, public search/track/analyze, RTI submission, and officer draft-regeneration endpoints enforce an in-process fixed-window rate limiter ([lib/rate-limit.js](lib/rate-limit.js)) returning HTTP `429` with `Retry-After`. By default (`TRUST_PROXY_HOPS=0`), `X-Forwarded-For` and `X-Real-IP` headers are ignored so clients cannot spoof headers to bypass limits; behind trusted reverse proxies, set `TRUST_PROXY_HOPS` to the exact hop count so the rightmost proxy-appended IP is used. Authenticated RTI/AI routes also key on `user:<id>` and login adds per-account throttling. Active buckets are never cleared under capacity pressure (`MAX_BUCKETS = 5000`; expired entries prune first, then new unseen keys fail closed). Because state lives in process memory, it protects a **single Node.js process only**; a distributed store (such as Redis) or upstream edge/WAF rate limiting is required before multi-instance or serverless production deployment.
- **Local Fonts**: [app/layout.js](app/layout.js) loads [app/fonts/GeistVF.woff](app/fonts/GeistVF.woff) via `next/font/local` with system-font fallbacks, so builds and runtime require no external font network access.

---

## Commands

```bash
# Start development server
npm run dev

# Run unit tests (Node.js built-in test runner)
node --test tests/*.test.mjs

# Create production build
npm run build

# Start production server (requires NODE_ENV=production & JWT_SECRET >= 32 chars)
npm run start

# Migrate existing data/db.json records into PostgreSQL (explicit Stage 3 operation)
npm run db:migrate-json
```

---

## Stage 3 — JSON-to-PostgreSQL Data Migration

The repository includes an explicit, non-destructive migration command (`npm run db:migrate-json`) backed by [lib/json-migration.js](lib/json-migration.js) and [scripts/migrate-json-to-postgres.mjs](scripts/migrate-json-to-postgres.mjs).

- **Scope boundary**: Running `npm run db:migrate-json` transfers data from `data/db.json` into the PostgreSQL `rti_ai_portal` database without switching live Next.js runtime persistence (application routes continue reading/writing `data/db.json` until Stage 4). It never runs automatically at startup or during `npm run dev`.
- **Prerequisites**: PostgreSQL running locally, `DATABASE_URL` configured in `.env`, `npx prisma migrate status` up to date, and `npx prisma generate` run.
- **Safety & Idempotency**: Computes and verifies SHA-256 hashes of `data/db.json` before and after migration (read-only on source JSON). Runs inside a single `prisma.$transaction`: missing rows are inserted, exact matching rows are skipped cleanly, and any conflicting existing destination row aborts the transaction cleanly without overwriting or deleting data.
- **Archive Sentinel (`u_archive`)**: Archived applications referencing `userId: "u_archive"` are linked to a dedicated non-loginable sentinel account (`isSystemArchive: true`, `passwordHash: null`) rejected by both login authentication and JWT session resolution ([lib/session.js](lib/session.js)).
- **Year-Specific Sequences**: `RtiSequence` is initialized from the highest existing numeric RTI suffix per year (e.g., `2025 -> 15`, `2026 -> 17`) and never lowered if a higher sequence already exists.
- **Post-Migration Validation & Failures**: Verifies table counts, preserved IDs, password hashes, FK integrity, timeline `seq` ordering, similarity scores, and sequences automatically; failures report the stage and exit non-zero without printing credentials.
