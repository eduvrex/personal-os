# Personal OS

A single-user life dashboard I built and use every day: school, tasks, calendar, money, goals,
journal, fitness and a startup inbox in one Next.js app, with an AI assistant that reads all of it
and suggests what to do next. I can add things from the web, a command palette or a Telegram bot
that also takes voice notes.

I wanted a second brain: one place to see everything, from school tasks to reminders. I also wanted
an agent I could message from my phone, to send me a daily memo and answer questions.

This is the public edition of my private repo. The code is the same, but my personal data, seed
files and two private modules are left out (see [What's not here](#whats-not-here)).

[![CI](https://github.com/eduvrex/personal-os/actions/workflows/ci.yml/badge.svg)](https://github.com/eduvrex/personal-os/actions/workflows/ci.yml)

## Screenshots

The real app running on the fictional demo dataset in `supabase/seed/demo.sql` — one theme per
screenshot, same Home dashboard.

**Night** (default)

![Home dashboard, night theme: today's rhythm, next steps toward goals, task inbox, brain search and reflect cards](docs/screenshots/personal-os-night.jpg)

**Day**

![Home dashboard, day theme: the same cards on ivory paper](docs/screenshots/personal-os-day.jpg)

## Highlights

It was built in waves from written specs with AI coding agents (Claude Code), then reviewed and
hardened. It has 17 tabs, 84 API routes and about 27k lines of TypeScript.

- One input box, a Telegram message or a voice note gets sorted into up to five items: task,
  event, journal entry, plan milestone, application or reading-list book. Claude does the sorting,
  with OpenAI and then a regex as fallbacks. Dates and times are checked against the original
  text so a model can't silently drop "Friday at 3".
- The money tabs sync accounts through Plaid with encrypted access tokens. One broken bank
  connection doesn't stop the others and gets a reconnect prompt. Spending has categories with
  overrides and budgets, net worth sits behind a PIN, and the wish list has a monthly cap.
- The school tab syncs Canvas, keeps course details from the syllabi and shows graded work by
  date. A lock-in mode turns the front page into an exam countdown with daily non-negotiables and
  a streak.
- An editable daily routine is merged with work shifts into a timeline for each day. The bot
  pings before focus blocks and asks how they went afterwards.
- Private journal entries, my academic record and the private part of the assistant's notes are
  kept out of the home page, résumés, exports and public AI prompts. Unit tests read the import
  graph and fail the build if a module that renders or exports data starts reading a private
  source (see [The guardrails](#the-guardrails)).
- All model calls go through one file, `src/lib/ai.ts`, which handles timeouts, retries, model
  tiers and messy JSON. A test fixes the list of modules allowed to call it.
- Vercel Cron runs the morning briefing, reminders and nudges. Backups go to a private storage
  bucket with private data removed first, and there is a view for checking what capture did.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript · Tailwind 4 · Supabase (Postgres) · Plaid ·
Anthropic + OpenAI · Telegram Bot API · Vitest + Playwright · deployed on Vercel.

## Architecture

```mermaid
flowchart LR
  subgraph Inputs
    W[Web UI / command palette]
    T[Telegram bot + voice]
    G[Gmail Apps Script feeds]
    X[External lifting app]
  end
  W --> API[Route handlers<br/>src/app/api]
  T --> API
  G --> API
  X --> API
  API --> LIB[Domain logic<br/>src/lib]
  LIB --> AI[ai.ts<br/>only LLM entry point]
  LIB --> DB[(Supabase Postgres<br/>RLS deny-all)]
  LIB --> P[Plaid / Canvas / iCal]
  CRON[Vercel Cron] --> API
```

Route handlers are thin: validate, then call a `src/lib` module. Every table has row-level
security enabled with no policies, so client roles can't read anything; only the server's
service-role key can. [ARCHITECTURE.md](ARCHITECTURE.md) maps the routes, modules, login and background jobs.

## Run it

You need Node 20+, a Supabase project, and at minimum the "Required" block of `.env.example`.
Every integration (Plaid, Canvas, Telegram, AI) is optional; its tab degrades gracefully.

```bash
npm install
cp .env.example .env.local        # fill in the required values

# create the schema, then (optionally) load the fictional demo data
for f in supabase/migrations/*.sql; do node scripts/apply-migration.mjs "$f"; done
node scripts/apply-migration.mjs supabase/seed/demo.sql

npm run dev                       # http://localhost:3000, log in with DASHBOARD_PASSWORD
```

```bash
npm run lint
npx tsc --noEmit
npm run test:unit    # vitest — 330+ tests, including the privacy guardrails
npm run test:e2e     # playwright — skips itself unless .env.local is configured
npm run build
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint, the type check, the unit
tests and a production build on every push and pull request, on Node 20. The build uses
placeholder environment values, so CI needs no secrets. The Playwright suite drives a real dev
server against a real Supabase project, so it is local-only: on a fresh clone `npm test` runs the
unit tests and reports the e2e specs as skipped.

## Layout

| Path | What's in it |
|---|---|
| `src/app/(dashboard)/` | One page per tab; each is a thin wrapper around a Board component |
| `src/app/api/` | Route handlers — validate, then call a `src/lib` module |
| `src/lib/` | Where the logic lives |
| `src/components/dashboard/` | The Board components |
| `src/components/ui/` | Primitives — Panel, Ring, Tag, CountUp, Marquee… |
| `supabase/migrations/` | Schema, applied in order with `scripts/apply-migration.mjs` |
| `supabase/seed/demo.sql` | A fictional student, for trying the app |
| `tests/unit`, `tests/e2e` | Vitest and Playwright |
| `docs/screenshots/` | The images shown above |
| `.github/workflows/` | CI |
| `design/` | Design-system bundle |
| `scripts/` | Migration runner and the Gmail → dashboard Apps Script forwarders |

## The guardrails

Each rule has a unit test that fails if it is broken.

| Rule | Test |
|---|---|
| Private journal entries and the personal space never reach the public Reflect feed, memory search or the nudge engine | `privacy.test.ts` |
| The academic record is only used by the nudge engine, to keep advice realistic. It is never shown or put in a résumé, briefing or export | `academicPrivacy.test.ts` |
| The assistant's notes have two tiers. Private items reach only the advisor and the private Q&A, never the home page, résumés, public nudges or backups | `knowledgeBasePrivacy.test.ts` |
| Only `src/lib/ai.ts` imports an LLM SDK | `llmGuardrail.test.ts` |
| Every table created by a migration is in the backup list, and private columns are removed before export | `backupTables.test.ts` |

## Fitness ingest

An external app can push workouts with `POST /api/fitness/workouts` and
`Authorization: Bearer $FITNESS_INGEST_SECRET`. The body is one workout or
`{"workouts": [...]}` (max 100). Each needs `external_id` (the idempotency key — re-sending
updates in place), `name` and `performed_at`; `type`, `duration_min`, `notes`, `source` and a
free-form `data` object are optional. Responses: `200 {"ok": true, "upserted": N}`, `400` on
validation errors (nothing written), `401` on a bad bearer.

## What's not here

The private repo also has a health log and a PIN-locked journaling space, plus my real profile,
CV, applications and knowledge base as seed data. Those are personal, so this edition leaves
them out; the remaining code builds and passes its tests without them.

## Status

In daily use since mid-2026. Single-user by design — there's one password and no sign-up.
