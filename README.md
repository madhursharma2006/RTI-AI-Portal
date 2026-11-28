# RTI·AI Portal

AI-assisted Right to Information (RTI Act, 2005) portal built with **Next.js 14 (App Router)**, **React 18**, and **Tailwind CSS**. Citizens can submit, track, and search RTI requests; Public Information Officers (PIOs) can review AI-assisted triage insights, edit or regenerate formal response drafts, approve/reject requests, and transfer applications under Section 6(3).

> **Important Notice — Prototype Status**
> This project is currently undergoing Phase 1 stabilization before database migration and feature completion. It is **not production-ready** in its current state.

---

## Requirements

- **Node.js** (verified locally on `v24.13.0`)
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

- `JWT_SECRET` **must** be set and at least **32 characters** long; otherwise authentication middleware and session endpoints fail closed (`500`).
- Session cookies automatically enforce the `Secure` flag in production ([lib/auth.js](lib/auth.js)), so serve production traffic over **HTTPS**.
- Do **not** deploy with the seeded demo accounts or local JSON storage enabled (see warnings below).

---

## Security & Architecture Warnings

- **Seeded Demo Accounts Protection**: Seeded citizen and department PIO demo accounts are enabled in local development (`NODE_ENV !== 'production'`), and **disabled by default in production** across seeding (`lib/db.js`), login (`app/api/auth/login/route.js`), session checks (`lib/auth.js`, `middleware.js`), and UI pages (`app/page.js`, `app/login/page.js`). Setting `ENABLE_DEMO_ACCOUNTS=true` opts in for controlled private demos only and **must never be enabled on a publicly accessible production deployment**. Legacy demo entries in `data/db.json` remain blocked in production unless opted in.
- **Current Storage Limitations**: Application data is currently stored in a local JSON file ([data/db.json](data/db.json)) via synchronous filesystem reads/writes ([lib/db.js](lib/db.js)). This is not safe for concurrent production traffic or serverless/ephemeral hosting and is scheduled for replacement in Phase 2 (Database Foundation).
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
```
