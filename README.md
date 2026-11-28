# RTI·AI Portal

AI-assisted Right to Information (RTI Act, 2005) portal built with **Next.js 16 (App Router)**, **React 19**, **Tailwind CSS**, **PostgreSQL**, and **Prisma ORM 7**. Citizens can file, track, and search RTI requests; Public Information Officers (PIOs) can review AI-assisted triage insights, edit or regenerate formal response drafts, approve/reject applications, and transfer requests under Section 6(3).

> **Database Phase Status — Complete**
> Runtime persistence has been fully migrated from local JSON storage to **PostgreSQL** via **Prisma ORM 7** (`@prisma/adapter-pg` + bounded `pg.Pool`), hardened with database-level `CHECK` constraints, row-level `FOR UPDATE` workflow locking, atomic year-specific `RtiSequence` allocation, and Stage 6/6.1 regression verification.

---

## Requirements

- **Node.js** `>= 20.9.0` (verified locally on `v24.13.0`)
- **npm** (`11.6.2` or compatible)
- **PostgreSQL** `18.x` (verified locally on PostgreSQL `18.6`)

---

## Database & Application Architecture

### Core Stack
- **Primary Database**: PostgreSQL (`rti_ai_portal` locally) managed with Prisma ORM `7.10.1` and `@prisma/adapter-pg` (`pg.Pool`).
- **Schema & Client**: [prisma/schema.prisma](file:///e:/RTI-AI-Portal/prisma/schema.prisma) generates the Node ESM client to `generated/prisma/`; runtime connection settings are configured in [prisma.config.ts](file:///e:/RTI-AI-Portal/prisma.config.ts) and [lib/prisma.js](file:///e:/RTI-AI-Portal/lib/prisma.js).
- **Entities & Relationships**:
  - `Department` — 13 statutory public-authority departments (`health`, `works`, `finance`, etc.).
  - `User` — Citizens and department-assigned officers (`UserRole`), plus non-loginable `u_archive` (`isSystemArchive = true`, `passwordHash = null`). Enforces case-insensitive email uniqueness (`User_email_lower_key`), archive password prohibition, and officer-department invariant (`User_officer_department_chk`).
  - `RtiApplication` — Owned by `User` (`userId`), assigned to `Department` (`departmentId`), optional `assignedOfficerId`, tracks `fee >= 0`, `dueDate >= createdAt`, and strict status/field invariants (`RtiApplication_status_fields_chk`).
  - `AiAnalysis` — 1:1 relational triage record per RTI (`confidence` bounded `0..100`, engine `'rules'` or `'claude'`).
  - `TimelineEvent` — Ordered immutable audit milestones per RTI (`seq >= 0`, unique `(applicationId, seq)`).
  - `SimilarReference` — Matched historical responded precedent links (`score` bounded `0..100`, `rank >= 0`, non-self-referential `sourceApplicationId <> matchedApplicationId`).
  - `RtiSequence` — Year-specific atomic sequence counters (`lastValue >= 0`) for collision-free `RTI-YYYY-NNNN` ID allocation.

### Persistence & Request Flow

```text
Frontend Pages / Client Forms (app/, components/)
  └─▶ Proxy Auth Guard (proxy.js) & Next.js API Routes (app/api/**)
        └─▶ Rate Limiting, Payload Validation & Session Resolution
              (lib/rate-limit.js, lib/validation.js, lib/auth.js, lib/session.js)
        └─▶ Domain Services & AI Fallback
              (lib/rti-service.js, lib/ai.js, lib/rti.js, lib/track.js)
              [Slow AI triage & drafting run strictly outside DB transactions]
        └─▶ PostgreSQL Repository Layer (lib/pg-repo.js)
              - createRtiApplicationRecord: validates citizen/dept before bumping RtiSequence
              - applyOfficerDecisionTx: SELECT ... FOR UPDATE row lock + status invariant checks
              - findUserByEmail: defensive case-insensitive lookup
        └─▶ Prisma Client Singleton & Bounded pg.Pool (lib/prisma.js, lib/pg-errors.js)
              └─▶ PostgreSQL Database (STRICT: fails cleanly on outage; zero JSON fallback)
```

### Completed Migration History (Stages 1–7)
1. **Stage 1–2 (Foundation)**: Relational Prisma schema and baseline migration (`20261128182918_init_phase2_postgres`).
2. **Stage 3 (Data Migration)**: Safe, idempotent JSON-to-PostgreSQL migration CLI (`npm run db:migrate-json`) with `u_archive` sentinel and year-specific `RtiSequence` initialization.
3. **Stage 4 (Application Integration)**: Replaced JSON runtime persistence across all API routes, SSR pages, and auth/session helpers with `pgRepo` transactional persistence; verified live HTTP write paths.
4. **Stage 5 (Hardening)**: Added forward-only SQL constraint migration (`20261129004800_stage5_hardening_constraints`), bounded `pg.Pool` management, idle-client error handlers, sanitized DB logging (`lib/pg-errors.js`), officer/role invariants, and concurrency race verification.
5. **Stage 6 & 6.1 (Audit & Targeted Remediation)**: Comprehensive regression audit followed by targeted fixes for bounded Anthropic timeouts/retries (`BUG-01`), archive RTI ID/department search (`BUG-02`), case-insensitive email lookup (`BUG-03`), and expired/invalid session UI redirects (`BUG-04`).
6. **Stage 7 (Final Audit & Closure)**: Final non-destructive verification of database integrity, build, tests, legacy JSON retirement, and architecture documentation.

### Legacy `data/db.json` Role
- [data/db.json](file:///e:/RTI-AI-Portal/data/db.json) is **never read or written during Next.js runtime request handling** (`app/`, `proxy.js`), and there is **no runtime fallback to JSON** when PostgreSQL is unavailable.
- It is retained solely as the immutable **baseline seed/migration source** for [scripts/migrate-json-to-postgres.mjs](file:///e:/RTI-AI-Portal/scripts/migrate-json-to-postgres.mjs) and disposable test-database seeding.
- Legacy Phase 1 module [lib/db.js](file:///e:/RTI-AI-Portal/lib/db.js) is retained only for isolated unit tests and is unused by production routes.

---

## Safe Setup & Database Commands

1. **Install dependencies and generate Prisma Client:**
   ```bash
   npm ci
   npx prisma generate
   ```

2. **Configure environment variables:**
   Copy [.env.example](file:///e:/RTI-AI-Portal/.env.example) to `.env` or `.env.local` (never commit files containing real secrets or DB credentials).

3. **Apply committed migrations safely (non-destructive):**
   > **Warning:** On existing or shared databases, always use `npx prisma migrate deploy` and `npx prisma migrate status`. Do **not** run `migrate reset` or drop tables.
   ```bash
   npx prisma migrate status
   npx prisma migrate deploy
   ```

4. **Optional one-time baseline data import (idempotent):**
   ```bash
   npm run db:migrate-json
   ```

5. **Run development or production server:**
   ```bash
   # Development
   npm run dev

   # Production build & start (requires DATABASE_URL and JWT_SECRET >= 32 chars)
   npm run build
   npm run start
   ```

---

## Environment Variables

| Variable | Required? | Default / Bounds | Purpose |
|---|---|---|---|
| `DATABASE_URL` | **Required** | — | PostgreSQL connection string used by Prisma & `pg.Pool`. |
| `PG_POOL_MAX` | Optional | `10` (`1`–`50`) | Maximum pooled PostgreSQL connections in [lib/prisma.js](file:///e:/RTI-AI-Portal/lib/prisma.js). |
| `PG_IDLE_TIMEOUT_MS` | Optional | `30000` (`1000`–`300000`) | Idle connection release timeout (ms). |
| `PG_CONNECT_TIMEOUT_MS` | Optional | `5000` (`500`–`60000`) | Connection/checkout timeout (ms) so outages fail fast. |
| `JWT_SECRET` | **Required in prod** (`>= 32` chars) | Dev fallback only outside prod | HS256 signing & verification key for `rti_session` cookies ([lib/jwt.js](file:///e:/RTI-AI-Portal/lib/jwt.js)). |
| `ANTHROPIC_API_KEY` | Optional | Falls back to rules & templates | Enables Anthropic Messages API calls in [lib/ai.js](file:///e:/RTI-AI-Portal/lib/ai.js). |
| `ANTHROPIC_MODEL` | Optional | `claude-sonnet-5-5` | Claude model ID used when `ANTHROPIC_API_KEY` is configured. |
| `ANTHROPIC_TIMEOUT_MS` | Optional | `12000` (`1000`–`30000`) | Bounded external AI request timeout (ms). |
| `ANTHROPIC_MAX_RETRIES` | Optional | `1` (`0`–`2`) | Conservative SDK retry cap for Anthropic calls. |
| `ENABLE_DEMO_ACCOUNTS` | Optional | Enabled in dev; **disabled in prod** | Opt-in (`true`) for seeded demo accounts in controlled demos only. |
| `TRUST_PROXY_HOPS` | Optional | `0` (`X-Forwarded-For` ignored) | Trusted reverse-proxy hop count (`0`–`10`) for IP rate limiting ([lib/rate-limit.js](file:///e:/RTI-AI-Portal/lib/rate-limit.js)). |

---

## Verification & Testing Commands

```bash
# 1. Validate Prisma schema and migration status
npx prisma validate
npx prisma migrate status

# 2. Run offline unit & mocked security/regression suite (skips live PG tests)
node --test tests/*.test.mjs

# 3. Run full suite including isolated disposable-DB PostgreSQL & HTTP integration tests
# PowerShell:
$env:PG_LIVE_TEST='1'; node --test tests/*.test.mjs
# Bash:
PG_LIVE_TEST=1 node --test tests/*.test.mjs

# 4. Production build
npm run build
```

### Testing Notes & Known Operational Scope
- **Safe DB Testing**: Live database tests automatically provision temporary databases (`rti_ai_portal_*_test_<pid>`) and drop them in `finally`, leaving `rti_ai_portal` untouched.
- **External AI Calls**: Without `ANTHROPIC_API_KEY`, AI provider behavior is verified using mocked Anthropic clients and deterministic rule/template fallback tests.
- **Rate Limiter Scope**: [lib/rate-limit.js](file:///e:/RTI-AI-Portal/lib/rate-limit.js) remains an in-process memory limiter (`MAX_BUCKETS = 5000`); multi-instance scaling should add a shared store (e.g., Redis) or edge/WAF rate limiting.
- **Fonts**: [app/layout.js](file:///e:/RTI-AI-Portal/app/layout.js) bundles local `GeistVF.woff` / `GeistMonoVF.woff` fonts for offline-safe builds.
