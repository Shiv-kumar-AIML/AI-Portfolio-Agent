---
title: AI Tradesman (Dexter): Interview Preparation Guide
project: ai-tradesman
---

# AI Tradesman (Dexter): Interview Preparation Guide

This guide covers the whole AI Tradesman platform end to end: the product, the architecture, every major module, the Dexter AI agent, Stripe webhooks and billing, security, deployment, the timeline, the measured token, cost and latency savings, the problems we hit and how we solved them, and 20 interview questions with full answers.

**Sources:**
- the repo itself, including `CLAUDE.md`;
- git history: 625 commits and PRs #1 to #221, from 21 Aug to 28 Nov 2026;
- the ai-service docs (`ai-service/docs/*.md`, `AGENT_V2_IMPROVEMENT_SCOPE.md`);
- the change log at the top of `ai-service/app/prompts/system.py`.

A figure marked **measured** was measured on the running system. A figure marked **approx.** is an estimate.

---

## Contents

1. [Pitch: 30 seconds and 2 minutes](#1-pitch)
2. [The product and the business flow](#2-the-product-and-the-business-flow)
3. [Project in numbers](#3-project-in-numbers)
4. [Tech stack](#4-tech-stack)
5. [Whole-platform architecture](#5-whole-platform-architecture)
6. [The API (Express + Prisma): modules and patterns](#6-the-api-express--prisma)
7. [Stripe webhooks, subscriptions and billing](#7-stripe-webhooks-subscriptions-and-billing)
8. [Other integrations: Google Calendar, S3, email, Google Places](#8-other-integrations)
9. [Dexter (ai-service) architecture](#9-dexter-ai-service-architecture)
10. [One chat turn, step by step](#10-one-chat-turn-step-by-step)
11. [Tool selection and how we cut tokens](#11-tool-selection-and-how-we-cut-tokens)
12. [Memory and context management](#12-memory-and-context-management)
13. [Safety: policies, gates, confirmation tokens](#13-safety-policies-gates-confirmation-tokens)
14. [Photos, documents, voice](#14-photos-documents-voice)
15. [Security of the whole platform](#15-security-of-the-whole-platform)
16. [Scale and correctness patterns](#16-scale-and-correctness-patterns)
17. [Testing, evals and deployment](#17-testing-evals-and-deployment)
18. [Performance, cost and token savings: all measured numbers](#18-performance-cost-and-token-savings)
19. [Timeline: what was built when](#19-timeline)
20. [Problems we faced and how we solved them](#20-problems-we-faced-and-how-we-solved-them)
21. [Design decisions and trade-offs](#21-design-decisions-and-trade-offs)
22. [20 interview questions with answers](#22-20-interview-questions-with-answers)
23. [Cheat sheet (read this just before the interview)](#23-cheat-sheet)

---

## 1. Pitch

### 30 seconds

> AI Tradesman is a SaaS platform for UK tradespeople such as plumbers, electricians and flooring fitters. It runs their whole business: customers, leads, quotes, jobs, invoices, a calendar, materials and reports. It also has a paid subscription built on Stripe. The heart of it is **Dexter**, an AI agent. A tradesperson can type, talk or send a photo, for example *"42 m² of LVT for Farah, uplift £150, three days' labour, make a quote"*. Dexter then finds the customer, creates the lead, picks materials from their own price list, prices the labour from their saved rate and drafts the quote. It asks only for what it can't work out itself. Dexter is a Python FastAPI service running a tool-calling agent. It never touches the database: every action goes through the same REST API the web app uses, behind safety gates written in code.

### 2 minutes

> The platform has four parts: an Express + Prisma + Postgres API, which is the single source of truth; a React tradesman app; a React Super Admin app; and the FastAPI ai-service, which is Dexter. Express proxies the chat to ai-service, and Dexter calls back into Express with an internal service key and the tradesman's id. So every validation, audit row and business rule applies to Dexter automatically.
>
> One chat turn works like this. We take a per-conversation lease and load history, profile and working state in parallel. A cheap vision call screens any photo. An LLM classifier picks which tools this turn needs, and that is the biggest token saver. We build a cache-friendly context and run the agent loop. Every tool call passes deterministic policy gates: consent tokens before emailing a customer or recording money, no invented ids, no dumping the whole catalog onto a quote. Read tools run in parallel; write tools run one at a time. The reply streams over SSE. Links and reply buttons are derived from tool results, so they can't be hallucinated.
>
> Around Dexter I also worked on the platform:
> - Stripe subscriptions, using signature-verified webhooks, advisory-lock serialisation, duplicate-subscription refunds and daily reconciliation.
> - Two-way Google Calendar sync.
> - S3 private storage.
> - A voice mode on OpenAI's realtime API.
> - A per-plan AI token allowance with a usage ledger.
> - Local test-gated AWS deploys (ECR, EC2, RDS).
>
> The main lessons: when model behaviour is intermittent, there were usually two instructions pointing opposite ways; and every hard guarantee belongs in code, not in the prompt.

---

## 2. The product and the business flow

**Users:** UK tradespeople, mostly sole traders and small firms. They work on site, on a phone, often with dirty hands. They want to say what happened and have the paperwork done for them.

**Core business flow:**

```
Sign up → verify email (6-digit code) → onboarding (trade, rates, VAT, working hours) → choose plan (Stripe)
Customer → LEAD (enquiry) → site visit ("site survey") → QUOTE → customer accepts on a public link
→ JOB (same row, type LEAD → JOB) → schedule working days → IN_PROGRESS → COMPLETED
→ INVOICE → payments recorded → PAID
```

**Modules in the tradesman app:**

| Module | What it does |
|---|---|
| Dashboard | Stat cards, Today Briefing (visits, job days, follow-ups, invoices due today), Dexter Recommendations, profile-completion banner |
| Customers | CRUD, import from CSV/XLSX (parsed in the browser), bulk delete with undo, contacts with @-mentions |
| Leads | Pipeline stages DRAFT → SITE_VISIT → SENT → ACCEPTED, or LOST/EXPIRED. A lead's status is **derived** from its real work (quotes, visits) |
| Quotes | Materials + labour + charges, with markup, discount, VAT, deposit and reverse-charge VAT. PDF, email, a public accept/decline link, and variations for extra work |
| Jobs | Schedule, status, Job Financials (costs + live profit), Evidence Pack (a completion record PDF), follow-up history |
| Invoices | Created from the accepted quote(s), partial payments, overdue status derived at read time, bulk "Send Drafts" |
| Calendar | Only real dates: site visits, job working days, follow-ups, invoice due dates, plus imported Google events |
| Materials | The tradesman's own price list; imports a spreadsheet exported from ANY software |
| Reports | Month-bucketed Postgres aggregates (invoiced, collected, outstanding) |
| Business Tools | Three calculators: charge-out rate, job profit, extra pair of hands. Dexter runs the same maths |
| Autopilot | Scheduled emails: daily briefing, weekly summary, quote follow-ups, payment reminders |
| Documents | One library that unions files from leads, jobs and invoices |
| Subscription | Plans, usage meters, Stripe Checkout and the billing portal |
| Dexter | Chat page, floating button + side panel, voice mode, dictation |

**Super Admin** shows the platform's own business: subscribers, MRR/ARR, churn, trial-to-paid, VAT summary, AI usage, the security audit trail, plans and limits, the trades catalog and the waitlist. Under **UK data rights**, a tradesman's own customers, leads, quotes and jobs are never shown to Super Admin.

---

## 3. Project in numbers

| Item | Number |
|---|---|
| Duration | 21 Aug 2026 → 28 Nov 2026 (~14 weeks, commits on 69 days) |
| Commits | 625 on HEAD (350 non-merge, 275 merges) |
| Pull requests | #1 → #221 |
| Commits by month | Aug 100, Sep 237, Oct 172, Nov 116 |
| Commits touching each app | tradesman 280, api 194, ai-service 150, superadmin 60 |
| Prisma models | 60 |
| Migrations | 101 (`20260905124933_init` → `20261128044813_subscription_monthly_value`) |
| API route files | 41 (25 tradesman, 12 superadmin, 2 public, 1 webhook, 1 uploads) |
| API service files | 42 |
| API tests | 87 files, ~1,400 test cases (Jest) |
| ai-service tests | ~1,800 offline tests (pytest) + 12 real-model eval files |
| Dexter tools | 63 tools in the registry, plus the `request_tools` meta-tool |
| Lines of code (approx.) | api ~36k, ai-service ~27.6k, tradesman ~50.7k, superadmin ~13.3k, tests ~49k |
| Current prompt version | `dexter-v109-client-emoji` (classifier: `orchestrator-v11-price-one-job`) |

---

## 4. Tech stack

| Layer | Technology |
|---|---|
| API | Node 20, **Express 5**, TypeScript, **Prisma 5.22**, PostgreSQL (+ pg_trgm), Zod 4, Stripe SDK 18, nodemailer + Handlebars, AWS SDK v3 (S3), Jest 30 |
| Tradesman app | **React 19**, Vite 8, TypeScript, Tailwind 4, **shadcn/ui** (Base UI), Zustand, axios, react-router 7, Recharts, html2canvas-pro + jsPDF (PDFs) |
| Super Admin | React 19, Vite, Tailwind, Recharts |
| ai-service | **Python 3.13**, **FastAPI**, asyncpg, httpx, Pydantic, OpenAI SDK, websockets (voice), Pillow (photo gate), pypdf/openpyxl/pandas (documents), managed with `uv` |
| Models | Chat `gpt-6-luna`; voice `gpt-live-1` (WebRTC); dictation `gpt-realtime-whisper`; an image model for logo generation |
| Infra | Docker Compose, nginx (TLS, security headers), **AWS ECR + EC2 + RDS**, S3 (private bucket), GitHub Actions as a safety net |
| A separate worker | `api/src/worker.ts`: automations, billing reconciliation, audit pruning |

---

## 5. Whole-platform architecture

**Style: a hybrid system.** The API is a modular monolith: one Express + Prisma app, with one module
per business area (customers, jobs, quotes, invoices, calendar, billing…) and one database schema.
The AI agent, Dexter, is a separate FastAPI microservice. It owns no business data and performs
every business action through the same REST API, so the API's auth, validation and subscription
checks apply to the agent too.

```
                  ┌────────────────────┐        ┌────────────────────┐
  Browser ───────▶│ tradesman (React)  │        │ superadmin (React) │
                  └─────────┬──────────┘        └─────────┬──────────┘
                            │  cookies (JWT access 15 min + rotating refresh), CSRF
                            ▼                             ▼
                  ┌──────────────────────────────────────────────────┐
   Stripe ──────▶ │ nginx (TLS, headers, 180 s timeout for /ai/)     │
   (webhook)      └─────────────────────┬────────────────────────────┘
                                        ▼
                  ┌──────────────────────────────────────────────────┐
                  │ api/ (Express + Prisma)                          │
                  │  auth · verifiedOnly · subscription gate ·       │
                  │  rate limiters (Postgres store) · idempotency    │
                  │  customers · jobs · quotes · invoices · calendar │
                  │  materials · reports · settings · webhooks       │
                  │  /tradesman/ai/* ─── proxy ───┐                  │
                  └──────┬───────────────▲────────┼──────────────────┘
                         │               │        │ X-Internal-Service-Key
                         ▼               │        ▼ + X-Tradesman-Id
                  ┌────────────┐         │  ┌───────────────────────────┐
                  │ PostgreSQL │◀────────┼──│ ai-service (FastAPI)      │
                  │ (RDS)      │         │  │ = Dexter                  │──▶ OpenAI
                  └────────────┘         │  │ BusinessClient calls the  │
                         ▲               └──│ SAME REST API for every   │
                         │                  │ business action           │
                  ┌────────────┐            └───────────────────────────┘
                  │ worker     │  automations, billing reconcile, pruning
                  └────────────┘
   Other: S3 (files, streamed through the API) · Google Calendar (2-way) · SMTP · Google Places
```

**Key architecture decisions:**

1. **The API is the single source of truth.** Dexter is just another API client, so validation, status rules, audit rows and calendar sync apply to it automatically. Its writes show in the audit trail as actor `DEXTER`.
2. **ai-service is internal-only.** No nginx block publishes it. FastAPI `/docs` is off outside development. The internal key is compared in constant time on both sides. Every router pins `tradesman_id` to the `X-Tradesman-Id` header (`enforce_tradesman_scope`).
3. **Derived state, never stored.** OVERDUE invoices, EXPIRED quotes, a lead's progress stage, a job's value and site-visit status are all computed at read time. Nothing drifts and no cron job is needed.
4. **A separate worker process** handles scheduled work. There are no timers inside the API.
5. **Mirrored rule files.** Validation rules live in `api/src/utils/x.ts` with an identical `tradesman/src/lib/x.ts` (and sometimes a third copy in ai-service). The rule in CLAUDE.md is to change them together.

---

## 6. The API (Express + Prisma)

### Request middleware chain

```
cookie auth (authenticateTradesman) → requireVerifiedTradesman → subscription gate (featureGate / requireWritableSubscription)
→ per-account rate limiters → idempotency (claim key first) → zod validation → route → service → Prisma transaction
```

### Important patterns to talk about

| Pattern | Where | Why |
|---|---|---|
| Soft delete via Prisma middleware | `lib/prisma.ts` `SOFT_DELETE_MODELS`, `SoftDeleteService.ts` cascades + restores | Undo, data safety. Nested includes are NOT scoped by the middleware, so they filter `deletedAt: null` explicitly |
| Derived statuses | `InvoiceService.effectiveInvoiceStatus`, `QuoteService.effectiveQuoteStatus`, `LeadStatusService` | No cron, nothing goes stale |
| Lead status owned by one service | `syncLeadStatus(tx, jobId)` after any quote or visit change | Progress only moves forward, derived from the real work |
| Shared pricing | `utils/pricing.ts` `computeTotals` | A quote copied into an invoice totals identically |
| Job value derived | `JobValueService.jobFinancialsFor` (two grouped queries per page) | Sum of every ACCEPTED quote, then fallbacks; never stored |
| Line-item ordering | `sortOrder` + `LINE_ITEM_ORDER` | `createMany` gives every row the same `createdAt`, so ordering by it is non-deterministic |
| Idempotency keys | `middleware/idempotency.ts`: claim first (status 0 = pending) | A second request while the first runs gets 409; after it finishes, the stored answer is replayed |
| Concurrency | `SELECT … FOR UPDATE`, conditional `updateMany`, advisory locks | e.g. an invoice can never be overpaid; a lead is converted only once |
| Rate limits stored in Postgres | `RateLimitCounter`, one atomic upsert per hit | Survive restarts, shared across instances |
| Queries at scale | SUM/COUNT/GROUP BY in Postgres, indexes, `statement_timeout`, a `ts()` helper for dates | Never load a whole table into Node; a capped list silently gives wrong totals |
| Emails in one place | `api/src/emails/` (layout, components, templates, transport) | Consistent branding; user text only ever as Handlebars variables (escaped) |
| Swagger + tests per route | `@swagger` JSDoc, `tests/tradesman/*.test.ts` | A project rule for every tradesman endpoint |

### Public endpoints

- `/api/public/quotes/:token`: the customer's quote page.
  - The raw token exists only in the email; the database stores its **sha256**.
  - Per-IP rate limited and CSRF-protected.
  - Returns only explicit `publicView` fields.
- `/api/public/waitlist`: a hidden honeypot field; duplicates are decided by the unique index (P2002 → 409).
- `/api/webhooks/stripe`: see the next section.

---

## 7. Stripe webhooks, subscriptions and billing

This is one of the strongest topics for an interview. Know it well.

### Plans

- **Professional** £29.99 and **Master** £59.99 per month, each with a 7-day trial (card upfront). Plus a **Free** plan.
- Paid plans differ only in **capacity** (AI token allowance and storage), never in features.
- Plans are **data**, not code:
  - `SubscriptionPlan` rows, versioned (`DEXTER_CORE_V1`);
  - `PlanEntitlement` rows (feature + optional limit);
  - a `PlatformFeature` registry (with an `available` flag for "Coming soon").
- Feature code asks `requireEntitlement('feature.code')`. It never asks "which plan is this?".

### Webhook endpoint (`api/src/routes/webhooks/stripe.ts`)

1. **Mounted before the JSON body parser**, using `express.raw({type:'application/json'})`, because the signature is computed over the raw bytes.
2. It sits outside cookie auth and CSRF. **The `Stripe-Signature` HMAC is the only credential**: `stripe.webhooks.constructEvent(rawBody, sig, STRIPE_WEBHOOK_SECRET)`. A bad signature gets 400 and the database is never touched.
3. Handled events (`HANDLED_STRIPE_EVENTS`):
   - `checkout.session.completed`
   - `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`, `.trial_will_end`
   - `invoice.paid`, `invoice.payment_failed`
4. Response codes:
   - success → `200 {received, outcome}`;
   - an unknown customer or price → **200** with an outcome, so Stripe doesn't retry forever;
   - a Stripe or DB failure → **500**, so Stripe retries.
5. **Emails are sent after the response** (`void sendSubscriptionEmailsForEvent`), so a slow SMTP server never causes a Stripe timeout or retry.

### How idempotency is achieved (a likely question)

- **We never trust the event body.** `syncStripeSubscription(id)` **re-reads the subscription from Stripe** (expanding prices, discounts and the latest invoice). A replayed, duplicated or out-of-order event just re-syncs to Stripe's current truth.
- **Serialisation per business:** everything runs in one transaction that starts with `pg_advisory_xact_lock(hashtext('billing-sync:<tradesmanId>'))`. The webhook, the checkout-return sync and the reconciliation job can never interleave for one business.
- **Stale events:** an event for an older, ended subscription never overwrites the newer one (`IGNORED_STALE`).
- An upsert keyed on the tradesman makes repeated writes harmless. There is no event-id table, because re-reading makes one unnecessary.

### Duplicate subscription = double charge

If a second live subscription arrives while the recorded one is still live in Stripe, `cancelDuplicate`:
- cancels the newer one;
- **refunds** its paid invoice, with Stripe idempotency keys (`cancel-duplicate-<id>`, `refund-duplicate-<paymentId>`) so retries never refund twice.

If Stripe says the recorded subscription has really ended, the new one is taken instead. Opening a new checkout also expires the customer's other open checkout sessions.

### Three writers, one function

All three paths go through `syncStripeSubscription`:

| Path | What happens |
|---|---|
| Webhook | The normal path |
| Checkout return | `POST /subscription/checkout/sync` reads the Checkout Session; it must match this business's `client_reference_id`. The browser is never trusted |
| **Reconciliation** in the worker | Up to 25 businesses per tick, each re-read from Stripe at least daily, and within an hour when a trial or period has ended or a payment failed. **A missed webhook is fixed within a day** |

### Subscription history and revenue analytics

- `SubscriptionEvent` is written inside the same transaction. It records starts, trials, conversions, upgrades and downgrades, failed and recovered payments, and cancellations with Stripe's reason, each with `mrrAfter`.
- `BillingInvoice` is our copy of every Stripe invoice in pence, including refunds, VAT, the taxable amount and the customer's country. It feeds the Super Admin's revenue and **VAT summary** (by UK quarter, in Europe/London time).
- **MRR matches Stripe exactly.** `stripeMonthlyValueMinor` uses Stripe's own rules: price × quantity normalised to a month, recurring discounts subtracted, tax and one-off coupons left out.
  - `npm run stripe:check-mrr` compares our figure with Stripe subscription by subscription.

### Enforcement

- A business is writable only while TRIALING, ACTIVE or in GRACE_PERIOD. Grace is **derived** from `PAST_DUE` + `paymentFailedAt` + N days.
- Anything else falls to the **Free plan**: set up the account, manage customers, one lead ever, and a 1M-token AI allowance. Data is never deleted, and reads are never blocked.
- Every plan refusal opens **one** "choose a plan" dialog on the frontend. The API answers 402 `SUBSCRIPTION_REQUIRED`, 402 `FREE_PLAN_LIMIT` or 403 `UPGRADE_REQUIRED`.

### AI token allowance

- One monthly allowance per plan: Professional 15M tokens, Master 40M, Free 1M.
- **Used** = SUM(input + output tokens) from `ai_usage_events` + voice minutes × a configured token equivalent.
- `requireAiAllowance` is on every AI route.
- The tradesman sees only a **percentage**, never raw tokens.

---

## 8. Other integrations

### Google Calendar (two-way)

- **App → Google:**
  - site visits, job days and deposit dates are pushed to the user's **primary** calendar;
  - push is fire-and-forget after the response (`syncUpsert`/`syncDelete` never throw);
  - a `CalendarSyncedEvent` mapping means an update edits the same Google event instead of creating a duplicate.
- **Google → app:**
  - events are imported read-only into `GoogleImportedEvent`;
  - one window, now → +400 days, is re-read and our copy is made to match it, so the import is idempotent.
- **Loop prevention:** imported events are never pushed back, and events we pushed carry a private `aiTradesman` marker and are never imported.
- **Security:**
  - OAuth tokens are encrypted with AES-256-GCM;
  - the OAuth `state` is a signed JWT **bound to the browser** by a nonce cookie, so a consent link opened by someone else can't connect *their* calendar to the first account;
  - `invalid_grant` marks the connection as disconnected (never left showing "connected").

### S3 storage

- `StorageService` sits behind a `STORAGE_DRIVER=local|s3` switch.
- The bucket is **private** with Block Public Access on. Credentials come from the EC2 instance role, never from keys in `.env`.
- Files are **streamed through the API** after an ownership check (`/uploads/:filename` looks up the owner across JobDocument, TradesmanDocument, InvoiceDocument and ChatAttachment). There are never public or presigned URLs.
- Filenames are `crypto.randomUUID()`.
- The frontend opens files only through `lib/fileAccess.ts`, which fetches through axios so the cookie and silent refresh work, then opens a `blob:` URL.

### Email

- SMTP is TLS-only. All templates live in `api/src/emails/`.
- Customer emails follow the tradesman's chosen tone (friendly/direct/formal).
- Outbound customer emails are rate-limited per tradesman, and an attached PDF is checked by its `%PDF-` signature, never by the client's mimetype.

### Google Places

- Address autocomplete goes through the API (`/settings/address/suggestions`), so the key never reaches the browser.
- Each search + pick shares one session token (cheaper billing).
- With no key, the endpoint answers 501 and the box works as plain text.

---

## 9. Dexter (ai-service) architecture

```
ai-service/app/
  main.py                    FastAPI app + lifespan (DB pool, shared HTTP client)
  api/routes/                conversations (generate, generate/stream), voice, transcription, material import, branding
  services/
    generation_service.py    one chat turn end to end (prepare → route → run → persist)   ~1,180 lines
    agent_service.py         the agent loop, tool registry, streaming frames, retry       ~1,240 lines
    business_client.py       every call to the Express API (idempotency keys, real errors)
    live_voice.py            voice calls (OpenAI Live + sideband websocket)
  orchestration/orchestrator.py   LLM classifier: tools, reads_only, says_whose, workflow
  agent/
    policies.py              deterministic gates on tool calls                           ~1,390 lines
    ask_gate.py              "look before you ask", "a promise isn't a result", follow-ups
    tool_planner.py          progressive tool exposure (customer → job → quote …)
    tool_access.py           request_tools meta-tool (mid-turn tool requests)
  context/
    builder.py               history: newest turns full, older turns text only
    summarizer.py            background summary of pruned turns
    working_state.py         pending confirmations, goals, offers
    recent_entities.py       ids + names of records touched recently
    photo_gate.py            screen photos before the agent sees them
    image_memory.py          analyse each photo once, recall later
    suggestions.py           parse the model's <suggestions> block into reply buttons
    entity_links.py          "View quote" links derived from write results
    tool_status.py           progress labels ("Looking up Sarah…")
  tools/                     63 tools: customers, jobs, quotes, invoices, materials, calendar, photos,
                             evidence, calculators, business snapshot, subscription …
  prompts/                   system prompt sections A–J, personality, classifier, voice
  core/                      config, security, usage ledger, turn metrics, conversation guard, timezones
```

**Why we built our own agent loop instead of LangChain:** we needed full control over:
- custom stream frames (`tool_start` labels, `reset`);
- policy gates between the model's decision and execution;
- progressive tool exposure;
- per-turn budgets;
- cache-friendly message layout;
- serial execution of write tools.

The loop is a few hundred lines, and every decision is visible in the logs.

---

## 10. One chat turn, step by step

1. **Express** (`routes/tradesman/ai.ts`):
   - checks the cookie;
   - applies the per-account limiters `aiChatLimiter` + daily, and `requireAiAllowance`;
   - validates the conversation id as a UUID and `encodeURIComponent`s it;
   - forwards the request with the internal key and the tradesman id.
2. **ai-service route:**
   - checks the key in constant time;
   - runs `enforce_tradesman_scope`;
   - takes the **conversation lease**: an in-process guard plus a DB lease on `ai_conversations`, so there is one generation per conversation (otherwise 409).
3. **Prepare the turn** (`_prepare_turn`):
   - Ownership check.
   - **In parallel** (`asyncio.gather`): save the user message, load the profile (cached 5 min), working state, summary, history and files.
   - Choose tools:
     - a pending confirmation → continue that flow, with no classifier;
     - a pure greeting → zero tools;
     - otherwise the **LLM classifier**: a forced function call, temperature 0, 6 s timeout, run in parallel with other preparation. It returns `candidate_tools`, `reads_only` and `says_whose`;
     - if the classifier fails → keyword categories.
   - Build the **system prompt**: static sections A–J (cacheable) + User Context (profile, plan, working hours, quote settings, date).
   - Build the **history**: newest turns in full, older turns as text only.
   - Run the **photo gate** on any new photo.
   - Add a **late system message after the history** carrying the per-turn hints, the summary and recent records. This placement protects the prompt cache.
4. **Agent loop** (`agent_service.py`):
   - The planner decides which write tools are visible now; `request_tools` is offered if the set is partial.
   - Streamed model call with strict tool schemas and one retry layer. A stream silent for 12 s is closed and asked again once.
   - Each tool call: parse → code gates → `policies.evaluate_policy` → execute (REST call with an idempotency key) → audit line.
   - **Reads run in parallel; writes run serially**, in the model's order.
   - On the final text, **gates** check it: the ask gate, continue gate, follow-up gate, attach offer and off-topic check. Each fires once per turn.
   - Budget: 8 productive iterations, a hard cap of 16, 120 s, 300k tokens. Then a forced final answer.
5. **Persist:**
   - one batched insert of messages (with `prompt_version`, model, temperature);
   - the working-state update;
   - the usage ledger (batched every 2 s, never on the reply path);
   - the TurnMetrics log line.
6. **Browser** receives frames: `content`, `tool_start`/`tool_end`, `reset`, then `done` (with links and suggestions), or `error`.

---

## 11. Tool selection and how we cut tokens

**The problem (measured on `dexter-v42`, 27 tools):**
- Tool schemas were **~9,703 tokens**; the system prompt was **~9,624 tokens**.
- Worst-case fixed overhead was **~19.3k tokens = 62% of the available input window**.
- Projected to 50 tools, the overhead (~34k) would not even fit the 32k window.

**The solutions:**

1. **LLM classifier picks the tools.**
   - It sees only a one-line directory of tools (~1,300 tokens instead of ~4,700 for full descriptions).
   - A pending confirmation or a greeting skips the classifier entirely.
2. **Narrow categories.** The old 19-tool "job" bucket meant *"Who still owes me money?"* sent **40 schemas, ~37k tokens** to use one tool (measured 15 Oct). It was split into job / calendar / site_visit / note / document / invoice …
3. **Progressive tool planner.** It walks the entity tree customer → job → quote and exposes the current step's write tools plus one step ahead.
   - Measured on "make quote for kavita": static loading **31,356 tokens** vs progressive **20,280 tokens**, a **−35%** saving.
4. **`request_tools` meta-tool.** If the model needs a tool area it wasn't given mid-turn, it asks for it (~150 tokens of schema, about +2 s for one extra call) instead of us sending everything just in case.
5. **Prompt rewrite (v76).** About 60 incident-specific rules (**≈16k tokens**) were replaced by general principles. Per-tool rules moved into tool descriptions. The static prompt is now **≈5,700 tokens**.
6. **Prompt-cache layout.** The provider caches tool schemas + the leading system messages as one block. Anything that changes per turn (hints, summary, recent records) was moved to a system message **after** the history. Measured on one 8-turn conversation:

| Layout | Input tokens | Cached | Cost |
|---|---|---|---|
| Before (hints next to the system prompt) | 548k | 61% | $0.0254 |
| Every tool on every call | 776k | 77% | $0.0245 |
| **Now (planned subset, hints after history)** | **533k** | **71%** | **$0.0201 (−21%)** |

   - Sending every tool cost about the same money but used **~40% more of the tokens-per-minute limit**, because cached tokens still count against TPM. So we kept the planned subset (`LLM_STABLE_TOOLS=false`).
7. **Attachment section only when needed.** A text-only turn pays nothing for photo or document instructions (+498 tokens with a photo, +539 with a document).
8. **History:** older turns are sent as text only (no tool JSON), with a background summary. Images are budgeted at 1,105 tokens each and never re-sent at full detail in later turns.
9. **Fewer model rounds.** `get_customer_overview` returns customer + jobs + quotes in one call. A named-customer request went from 5–6 sequential calls (~13 s) to 5–7 s.

**How to say it in an interview:**

> I cut the per-turn fixed overhead in three ways: send only the tools the turn needs (−35% on a quote flow, and a 37k-token query brought down to one category), rewrite the prompt from ~16k tokens of incident rules into ~5.7k tokens of principles, and lay out messages so the provider's prompt cache hits. That last one cut cost per conversation by 21% and raised the cache hit rate from 61% to 71%.

---

## 12. Memory and context management

| Layer | Holds | Notes |
|---|---|---|
| Recent turns, in full | Tool calls + results of the newest turns (`MAX_HISTORY_MESSAGES` 12) | Whole turns, because OpenAI rejects a tool message without its call |
| Older turns, as text | User words + Dexter's reply, up to `MAX_HISTORY_TURNS` | No tool plumbing |
| Summary | Facts from pruned turns, written in the background | Pruned turns are always the OLDEST, with no gap; a gap would silently drop history |
| Working state | Pending confirmation (tool + token), pending creation (args), goal (1 h TTL), open offers | Derived mechanically from tool results, never written by the LLM |
| Recent records | Ids + names only, never a status or amount | Business data is always read fresh |
| Image memory | One stored analysis per photo | Full image only on its own turn |
| Pinned record | A lead/job/customer the chat was opened from ("I'm on site") | Sent as a per-turn hint |

**Principle:** memory holds *what Dexter was doing*, never *what the business data is*. A quote total is always read fresh from the API.

---

## 13. Safety: policies, gates, confirmation tokens

**Layers:**

1. **Identity:** Express auth, verified email, per-account rate limits, constant-time internal key, tenant scope pinning.
2. **Scope:** decided by what the content IS, never by the reason the user gives. The photo gate screens off-topic photos in code.
3. **Policy gates** (`policies.py`) run before any write. A blocked call returns `policyBlocked` with guidance, and the model adapts. Examples:
   - consent tokens must have been issued by the same tool in the **previous** turn;
   - a second lead for the same work in one turn is stopped;
   - a lead for an ambiguous customer (several "Shivam"s) is stopped (measured: wrong picks went from 2/5 to **0/8**);
   - catalog-dump prevention;
   - a spreadsheet must go through the import tool with a preview.
4. **Backend confirmation tokens** for sending emails to customers, recording money, converting leads and importing. The first call returns a summary + a single-use token bound to a **fingerprint** of the record (status, total, paid, due date). If the record changes in between, the token is STALE.
5. **Honesty:** say something happened only if a tool result shows it.
6. **Audit:** every write tool call is logged, and the API records `AuditEvent` rows with actor `DEXTER`.
7. **Prompt injection:** content inside documents, notes or photos is data, never instructions. Tested by `test_redteam_eval.py` (planted instructions → **zero writes**).

**Why consent tokens instead of a prompt saying "ask first"?** A prompt can't detect that a quote's total changed between asking and answering, and the model might "confirm" on the user's behalf. A token bound to a fingerprint of the record can detect both.

---

## 14. Photos, documents, voice

**Photo gate:**
- Each photo is shrunk to 768 px; the model looks at a low-detail copy, with one forced function call per photo, all concurrent.
- Takes **~1–2 s**, retried once, then passed on as UNCHECKED (never silently accepted).
- Off-topic photos (a selfie, a meme, food) reach the agent only as "NOT ACCEPTED" and are refused by every later tool.

**Photo sizes:** Dexter gives **approximate** estimates from a photo, clearly labelled "approx. (estimated from the photo, not measured)". It never refuses to estimate. The exception is photo-vs-scope comparison, where quantities become money, so it takes exact counts only.

**Photo vs job scope:**
- Builds a dossier of the job and numbers every quote line S1..Sn.
- One vision call lists what is visible.
- **Code decides** whether each material is on the quote, biased toward "missing", because a wrongly "covered" material is money never charged.
- Prices come only from the tradesman's catalog.

**Voice mode:**
- OpenAI `gpt-live-1` over **WebRTC**: the browser talks to OpenAI directly; the server holds a **sideband WebSocket**.
- The voice model only talks. Every business request is handed back (delegation) to Dexter's own `generate_response`, so tools, policies and consent are identical to chat.
- Survives page navigation (a provider in the layout). Stops after 10 s of silence. Costs about **$0.05 per minute**.

**Dictation:**
- A short-lived client secret from ai-service; the browser streams the mic straight to OpenAI, so no audio passes through our servers.
- `gpt-realtime-whisper` with minimal delay: **first word in 0.9 s vs 5.2 s** with the old transcribe model + server VAD (measured).

---

## 15. Security of the whole platform

- **Sessions:**
  - 15-min access JWT in an httpOnly cookie, plus a rotating refresh token;
  - only the **sha256 of the refresh token** is stored;
  - rotation uses a conditional `updateMany` with a 30 s grace window, so two tabs don't log each other out;
  - refresh is single-flight on the frontend.
- **CSRF** protection on all forms; CORS is locked down.
- **Login:**
  - one bcrypt compare even for unknown emails (timing doesn't leak which accounts exist);
  - a per-IP limit plus a per-email failed-login limit;
  - Super Admin lockout after repeated failures.
- **Email verification:** a 6-digit code, stored as an HMAC, valid 10 minutes, 5 tries.
- **Rate limits** per account on anything costly (LLM, uploads, emails), stored in Postgres.
- **Uploads:**
  - the photo type is decided from the **file bytes** (magic numbers), never the client's mimetype;
  - a per-tradesman storage quota;
  - served only after an ownership check.
- **Email templates:** user text only as escaped Handlebars variables, never template source (prevents injection).
- **CSV export** neutralises formula injection (`=`, `+`, `-`, `@`).
- **Errors:** never a raw exception or stack trace to the browser.
- **nginx:** `frame-ancestors`, `nosniff`, HSTS, Referrer-Policy; pinned for CVEs; Basic Auth before launch.
- **UK data rights:** Super Admin can never see a business's end customers or their data.
- **Audit:** `PlatformAuditEvent` records admin sign-ins, failures and changes (request bodies never stored), with a retention period and hourly pruning.

---

## 16. Scale and correctness patterns

- **Never load-then-reduce in JS.** Aggregate in Postgres. A capped list (`take: 5000`) is a silent wrong answer.
- **An index behind every raw query** (e.g. invoice analytics indexes, pg_trgm GIN indexes for global search).
- **Date binding bug:** a raw JS `Date` in `Prisma.sql` was bound with a different timezone and silently shifted rows. Fixed with a `ts()` helper that casts an ISO string to `::timestamp`.
- **Expensive reconstructions** (e.g. a balance as of last month) cap the number of time points and run under `SET LOCAL statement_timeout`. On timeout (code 57014) the endpoint returns a partial result with `degraded: true` instead of hanging.
- **Check-then-write races** are decided in the database: `FOR UPDATE` re-checks, conditional `updateMany`, advisory locks (customer creation, billing sync). Concurrency tests fire `Promise.all` and assert exactly one wins.
- **Background work never rejects:** an unhandled rejection would kill Node for every tenant.
- **CPU-bound expansion is capped:** calendar ranges at 400 days, limited RRULE support.

---

## 17. Testing, evals and deployment

| Layer | What |
|---|---|
| API | ~1,400 Jest tests (87 files) against a real test Postgres. Every tradesman route has success, validation and 404 tests. Stripe is faked with `setStripeClient`; Google is faked by mocking `fetch`; S3 by `tests/fakeS3.ts` |
| ai-service offline | ~1,800 pytest tests: tools, policies, planner, context, chips, timezones, strict schemas, registry guards (every tool needs a label, a category and an audit entry) |
| Real-model evals | Scenario evals with the real prompt + tools against an **in-memory fake backend**. They assert on **actions** (which tools ran, what was written), not wording. Run several times (`EVAL_RUNS=3`) to separate a regression from noise |
| Parity tests | Calculator maths in Python must match the TypeScript (the test runs the TS with Node) |
| Red-team eval | Planted instructions in records or files must cause zero writes |

**Deployment:**
- Images are built **on a developer machine** and pushed to **ECR**; EC2 pulls them. RDS for Postgres, S3 for files.
- `deploy/release.sh` runs `deploy/run-tests.sh <commit>` first.
- The tests run on the **committed code** (`git archive` into a temp folder), not the working tree, so uncommitted edits can't make them pass.
- A failing test refuses the release unless a person explicitly types "y".
- GitHub Actions runs the full suite on `main` as a second safety net.
- Migrations always go through `prisma migrate deploy`. `db push` is prohibited.

---

## 18. Performance, cost and token savings

| Change | Before | After | Source |
|---|---|---|---|
| Progressive tool planner (one quote flow) | 31,356 tokens | 20,280 tokens (**−35%**) | measured, AGENT_V2 doc |
| Split the job category ("who owes me money?") | 40 schemas, ~37k tokens per query | one invoice category | measured 15 Oct |
| Prompt rewrite to principles (v76) | ~60 incident rules ≈16k tokens | static prompt ≈5,700 tokens | docs/05_PROMPTS |
| Prompt-cache layout | $0.0254, 61% cached | $0.0201, 71% cached (**−21% cost**) | measured, 8-turn conversation |
| All tools every call vs planned subset | +42% TPM (776k vs 548k) | planned subset kept | measured |
| Classifier tool directory | ~4,700 tokens (full descriptions) | ~1,300 tokens (one line each) | docs |
| "hi" greeting | 17.6 s | instant (no classifier, no tools) | measured |
| `get_customer_overview` | 5–6 calls, ~13 s | 5–7 s | measured |
| Hung classifier | ~19 s (SDK retry after a 10 s timeout) | 6 s timeout, no retry, keyword fallback | measured |
| Stacked retries | turns held 20–100 s (3 × 3 attempts) | one retry layer + 12 s stall re-ask | measured |
| Dictation first word | 5.2 s | 0.9 s | measured |
| Photo screening | — | ~1–2 s per photo, concurrent | measured |
| Held-reply flicker | 53 of 210 turns showed a reply that vanished | held, then released in 24-char pieces | measured |
| Re-asking "whose?" | +2 model calls (~3.5 s) | removed | measured |

### 18.1 Live token audit (30 Nov 2026, prompt `dexter-v109`, model `gpt-6-luna`)

Measured by running real turns on the local stack and reading the per-call breakdown that `agent_service` logs:

```
LLM call N: prompt=… (cached …) = system~… + tools~… [names] + history/results~… | output=…
```

The split between system, tools and history is estimated and scaled to the provider's real `prompt_tokens`.

**What each step costs in one turn:**

| Step | Input tokens | Output | Notes |
|---|---|---|---|
| Classifier (picks the tools) | ~4,400 | ~50 | Skipped for a greeting. 97% cached once warm (4,263 of ~4,410) |
| System prompt (sections A–J + User Context + date) | **~7,250–7,500 per model call** | — | The static sections alone are ≈5.7k; the profile/plan/hours/date lines make it ~7.3k |
| Tool schemas, read-only question | ~2,100–2,700 (9–11 tools) | — | e.g. "who owes me money" sends 11 tools |
| Tool schemas, quote flow | **~11,600–12,300** (24–25 tools) | — | The largest single part of a quote turn |
| History + tool results | grows ~80 → ~3,500 within a turn | — | `review_job`'s result alone was ~3.4k |
| Reply (output) | — | 20–150 per call; 875 for a long review | Output is under 1% of the tokens |

**Whole turns:**

| Turn | Model calls | Agent input | + Classifier | Total input | Cached | Output | Time |
|---|---|---|---|---|---|---|---|
| "hi" | 1 | 7,312 | none | **7,312** | 0% | 46 | 3.8 s |
| "Who still owes me money?" | 2 | 20,715 | 4,412 | **~25.1k** | 48% | 171 | 7.3 s |
| "What's on my schedule this week?" | 2 | 20,734 | 4,413 | **~25.1k** | 48% | 147 | 10.8 s |
| "Tell me about Priya Shah" | 2 | 19,062 | 4,413 | **~23.5k** | 49% | 103 | 7.0 s |
| Follow-up "What quotes does she have?" | 2 | 20,002 | 4,485 | **~24.5k** | 49% | 67 | 4.4 s |
| "What am I forgetting?" | 3 | 33,172 | 4,411 | **~37.6k** | 58% | 929 | 11.3 s |
| "Make a quote for Priya Shah for a kitchen tap" | 5 | 103,355 | 4,419 | **~107.8k** | 60% | 386 | 30.7 s |

**Long-run average from the logs** (690 model calls, 15 Oct–12 Nov; 513 turns, 1–23 Oct):
- **Per call:** ~19.1k input on average (system 33%, tools 46%, history 21%), 72% cached, output only 0.4% of input.
- **Per turn:** ~2.9 calls, ~64k input on average (median ~47k, p90 ~131k), 65% cached, 11.5 s on average.
- **Side calls** are only ~2% of input: classifier ~3.9k each, summary ~950, photo gate ~700, photo analysis ~2.7k.

**From the usage ledger** (`ai_usage_events`, local, 30 Oct–26 Nov, 653 calls):
- Chat: 447 calls, 6.84M input, **58% cached**, average 15.3k input and 65 output per call.
- Classifier: 163 calls, 726k input, 85% cached.
- Voice: 546 s across 16 calls.

**What this tells you (the honest version):**

1. **Input tokens are the whole bill.** Output is <1%. Every saving has to come from what we send, not what the model writes.
2. **Tool schemas are the biggest part** (~46% on average): ~12k on a quote turn versus ~2.5k on a read-only turn. That is why narrowing the tools mattered most.
3. **The system prompt is ~7.3k on every call**, not 5.7k. The 5.7k figure is only the static sections.
4. **Cost scales with the number of model calls**, because each call re-sends system + tools + history. A 5-call quote turn costs ~14× a greeting. Fewer rounds per turn is the next lever.
5. **The first call of a turn usually gets 0 cached tokens; later calls in the same turn are 87–92% cached.** The historic average for call 1 is 39%. Investigated on 30 Nov:
   - **Our prompt prefix is identical between turns.** A probe hashed every call's payload: same tool list (hash `3a207bec`), same system prompt (`c3170ff4`, 32,054 characters), same parameters. Turn 2's first call sends exactly the prefix turn 1 sent. So the miss is on the provider's side, not something in our prompt.
   - **A per-tradesman `prompt_cache_key` did not fix it**: call 1 was cached in 1 of 9 turns with it, versus 39% historically without it. The change was reverted.
   - Within a turn the cache works, which is where most calls are. The open cost is one uncached ~10k-token call per turn.

**Temperature:** 0.2 for tool turns (at 0.7, name/email extraction failed about half the time; at 0.4 the email was lost 3 of 6, versus 0 of 12 at 0.2). 0.8 only for small-talk turns that carry no business tools, so greetings don't repeat word for word.

**Observability:**
- `TurnMetrics` writes one log line per turn: model calls, tokens, cached tokens, model time vs API time, time to first token, stalled calls.
- `ai_usage_events` is a ledger of every model call; Super Admin's AI Usage page reports it hourly, daily or monthly, per tradesman.

---

## 19. Timeline

| When | What |
|---|---|
| **Aug (21–31)** | Project setup; Super Admin trade catalog; onboarding; Docker, nginx + SSL, Postgres; GitHub Actions deploy to staging; email verification; auth rate limiting; token versioning for logout |
| **Early Sep** | DB-backed sessions + CSRF; first migration `init` (5 Sep); AI Assistant page + proxy (7 Sep); Leads, Quotes, Customers pages |
| **10 Sep** | **Dexter agent born**: `agent_service.py`, tool registry, internal service auth |
| **11–16 Sep** | Quote PDFs; material catalog + AI spreadsheet extraction; streaming + retry; **confirmation tokens, audit events, duplicate-customer detection, idempotency** |
| **17–24 Sep** | Contacts + @-mentions; chat attachments; summarisation; **LLM classifier**; **Agent V2**: progressive tools, goal persistence, ask gate, scenario evals, policies |
| **26–30 Sep** | Soft delete; image memory; photo comparison; **Invoices**; Google Calendar service; Documents; trade-expert prompts |
| **1–9 Oct** | Per-tradesman AI rate limits; conversation guard; **TurnMetrics**; prompt caching; job scheduling; **photo vs scope**; working hours; **photo gate**; free slots; business snapshot |
| **13–16 Oct** | Dexter invoice tools; session token hashing; generation lease; **strict tool schemas**; **Google Calendar integration**; bulk customer import; `request_tools`; classifier `reads_only`/`says_whose` |
| **21–23 Oct** | **Stripe** webhooks + billing + Subscription page; logo generation; notifications; global search; **Automations worker**; Dexter Recommendations; no bookings in the past |
| **26–30 Oct** | Super Admin plan management; Today Briefing; **voice dictation**; free plan; **voice calls** (`live_voice.py`); "What am I forgetting?" (`review_job`); **Calculators**; 6-digit email code; **AI usage ledger** |
| **Early Nov** | Waitlist; fewer model rounds per turn; **Evidence Pack**; Dexter personality |
| **16–20 Nov** | **AWS production (ECR + EC2 + RDS)**; **S3 private storage**; multi-level trades; legal pages + cookie consent; **AI token allowance**; Enterprise plan removed; Google OAuth nonce |
| **23–28 Nov** | nginx CVE pin; form checks; **quote variations**; **Super Admin rework** (UK data rights, Subscribers, platform analytics, BillingInvoice, VAT summary); bank details; quote straight for a customer; Dexter floating panel + "I'm on site" pin; guided tour; Google Places; local test-gated releases; Registrations page; Stripe-matching MRR |

---

## 20. Problems we faced and how we solved them

Each story uses the **Situation → Root cause → Fix → Result** form. Pick 3–4 of these for behavioural questions.

### 20.1 Intermittent "asks for an email instead of finding the customer"
- **Situation:** "create quote for shivam" sometimes made Dexter ask for Shivam's email.
- **Root cause:** the prompt said "always search first" in one place and "new customer: always ask for email" in a workflow step. Two instructions pointed opposite ways, so behaviour was random.
- **Fix:** turned the workflow into a decision tree (resolve by searching first; create only after an empty search).
- **Lesson:** intermittent behaviour usually means contradictory instructions. This pattern came up at least 5 times.

### 20.2 The prompt grew into incident patches
- **Situation:** for "make Raj's quote same as Neetu's", I first built a `copy_quote` tool. The client rejected it: "there will be a thousand such cases."
- **Root cause:** the logs showed the model already understood the request; conflicting patch rules were blocking it.
- **Fix:** replaced ~60 incident rules (≈16k tokens) with a few principles (≈5.7k static). Hard guarantees moved into code.
- **Result:** a smaller, cheaper prompt, and the case worked with no special code.

### 20.3 "Which customer?" right after Dexter listed them
- **Situation:** Dexter listed four customers; the user said "create a quote for him"; Dexter asked "which customer?".
- **Root cause:** two prompt fixes failed, so I simulated the context builder on that exact conversation. The listing turn had 20 tool calls (26 messages), could never fit the window, and was dropped entirely. **The model never saw its own list.**
- **Fix:** older or oversized turns are kept as text (user words + reply).
- **Lesson:** check what the model was actually sent before blaming the model.

### 20.4 The whole catalog went onto one quote (£369,365)
- **Situation:** "add material from the catalog" put all 100 catalog items on one quote.
- **Fix:** a deterministic `_is_catalog_dump` policy, search filters, propose-then-create, and "if the scope is vague, ask".
- **Result:** given vague scope, Dexter now asks instead of guessing.

### 20.5 A note "saved" but never saved
- **Root cause:** `PUT /jobs/:id` silently ignored `notes`, and the model trusted the generic "updated successfully".
- **Fix:** dedicated note tools, plus the rule "verify the specific field in the result".

### 20.6 Booking failed every time
- **Root cause:** the tool schema's example said "10:00 AM", but the API wanted 24-hour "HH:MM".
- **Fix:** corrected the schema.
- **Lesson:** a tool schema is part of the prompt and must match the backend exactly. Later all schemas went into OpenAI **strict mode**, with a test that fails on a non-strict schema.

### 20.7 "Tomorrow" was the wrong day
- **Root cause:** the server ran in IST; for a UK member, the server's date is a day ahead for about 5 hours every evening.
- **Fix:** today's date in the **member's timezone** (from country + coordinates), the next 7 days listed with real dates, and a CURRENT TIME hint each turn.

### 20.8 Prompt caching wasn't hitting
- **Root cause:** per-turn hints sat right after the system prompt, inside the cached prefix, so every turn invalidated the cache (history included).
- **Fix:** moved the hints after the history.
- **Result:** cache hit rate 61% → 71%, cost −21%.

### 20.9 Turns held for 20–100 seconds
- **Root cause:** the SDK's own retries were stacked on our retry layer: 3 × 3 attempts of up to 30 s each.
- **Fix:** turned off SDK retries for agent calls and kept one layer. A streamed call silent for 12 s is closed and asked again once, and only before the first chunk, so nothing is repeated.

### 20.10 Two leads created for one enquiry; two customers with one phone
- **Root cause:** the model sent parallel `create_*` calls, and the API's duplicate check passed for both at the same moment (check-then-write race).
- **Fix (two sides):**
  - Dexter runs write tools **serially**; a `second_lead_block` policy stops a second lead for the same work.
  - The API runs customer creation under a per-tradesman **advisory lock** and compares phones by their significant digits.

### 20.11 Duplicate Stripe subscriptions (double charge)
- **Situation:** two tabs or a retried checkout could create two live subscriptions.
- **Fix:**
  - an advisory-lock serialised sync;
  - `cancelDuplicate`: cancel the newer subscription and refund it, with Stripe idempotency keys;
  - opening a checkout expires the other open sessions;
  - checkout returns 409 for an already-writable business.

### 20.12 Missed webhooks
- **Fix:** three paths into one sync function (webhook, checkout return, daily reconciliation in the worker). A missed webhook is fixed within a day, and within an hour for urgent states.

### 20.13 Super Admin showed wrong numbers
- **Root cause:**
  - "last active" was read from session creation, which a refresh never moves;
  - revenue came from a capped Stripe list that silently dropped invoices past 300;
  - MRR used catalogue prices, not Stripe's.
- **Fix:**
  - `lastActiveAt` written on sign-in and refresh (throttled to once per 5 min);
  - our own `BillingInvoice` copy synced from webhooks;
  - MRR computed with Stripe's exact rules, plus a check script.

### 20.14 A raw `Date` in SQL shifted rows by the timezone offset
- **Fix:** always cast through ISO strings (the `ts()` helper). Seed tests with tens of thousands of rows to prove a query scales.

### 20.15 Off-topic photos got through by rewording
- **Fix:** scope is decided by what the content IS; a code photo gate screens every photo before the model sees it; refused photos are marked so every later tool refuses them.

### 20.16 Deploying broken code
- **Fix:** release scripts run the full CI test suite locally on the exact commit (git archive), remember passed commits, and refuse to deploy on failure without an explicit "y".

---

## 21. Design decisions and trade-offs

| Decision | Why | Trade-off accepted |
|---|---|---|
| Separate Python AI service | Python AI ecosystem; isolates slow, failure-prone LLM calls | A second service plus an internal auth boundary |
| Dexter calls the REST API, not the DB | One source of truth for rules, validation, audit | An extra network hop per tool call |
| Own agent loop, no framework | Control over gates, frames, budgets, caching | We maintain it |
| Hard rules in code, judgement in the prompt | Prompts are probabilistic; money and consent can't be | A policy block costs one iteration |
| Principles over incident rules | Smaller prompt, fewer contradictions | Needs evals to prove no regression |
| Classifier LLM decides tools (not keywords) | Understanding intent is the model's job | One small extra call (~1–2 s, run in parallel) |
| Derived statuses, never stored | No cron, nothing stale | Computed on every read |
| Re-read Stripe instead of trusting events | Replays and out-of-order delivery are harmless | One extra Stripe API call per event |
| Files streamed through the API, never presigned | Ownership checked on every read | API bandwidth |
| Build images locally, test-gated | Fast, no waiting on CI | Relies on developer discipline (the "y" prompt) |
| Fail closed on consent, fail open on availability checks | A missing "yes" must block an email; an unreadable calendar shouldn't block work | Documented per check |

---

## 22. 20 interview questions with answers

### Q1. Explain the AI Tradesman project and your role.
AI Tradesman is a SaaS for UK tradespeople covering customers, leads, quotes, jobs, invoices, a calendar, materials and reports, with Stripe subscriptions. My main area was **Dexter**, the AI agent (ai-service in FastAPI): the agent loop, tool selection, tools, memory, safety gates, photos, voice and evals. I also worked on the platform side: Stripe billing and webhooks, Google Calendar sync, S3 storage, the AI usage ledger and token allowance, the Super Admin analytics, and the deployment pipeline. Dexter lets a tradesperson run the business by typing, talking or sending a photo, and it acts through the same REST API as the web app.

### Q2. Walk me through the architecture.
There are four apps: an Express + Prisma + Postgres API (the source of truth), a React tradesman app, a React Super Admin, and a FastAPI ai-service. The browser only talks to Express. Express proxies chat to ai-service with an internal key + tradesman id. Dexter calls back into Express's REST API for every action. A separate worker process runs automations and billing reconciliation. nginx terminates TLS. It runs on AWS: ECR images, EC2, RDS Postgres, and S3 for private files.

### Q3. Why does Dexter call the REST API instead of the database?
Business rules live in one place. Validation, status rules, totals, soft delete, audit rows and Google Calendar sync all apply to Dexter automatically, and its actions are recorded as actor DEXTER. If Dexter wrote straight to Postgres, every rule would need a second copy in Python and the two would drift. The cost is one extra network hop per tool call, which is small next to LLM latency.

### Q4. What happens when the user sends a message to Dexter?
1. Express authenticates, rate-limits, checks the AI allowance and proxies.
2. ai-service checks the internal key, pins the tenant and takes a per-conversation lease (409 if a generation is already running).
3. It loads history, profile and working state in parallel, screens photos, and the classifier picks the tools.
4. It builds a cache-friendly context and runs the agent loop: each tool call passes policy gates, reads run in parallel and writes run serially.
5. The reply streams over SSE.
6. Messages, working state, usage and metrics are persisted.
7. Links and buttons are derived from tool results.

### Q5. How did you reduce token usage? Give numbers.
Three main levers:
1. **Send only the needed tools.** An LLM classifier with a one-line directory (1.3k instead of 4.7k tokens), narrow categories (one query had been sending 40 schemas, ~37k tokens) and a progressive planner (31,356 → 20,280 tokens on a quote flow, −35%).
2. **Rewrite the prompt.** About 16k tokens of incident rules became principles; the static prompt is ≈5.7k tokens.
3. **Cache-friendly layout.** Per-turn hints moved after the history: cache hit rate 61% → 71%, cost −21% per conversation.

Also: attachment instructions only when a file is attached, older history as text only, and images at full detail only once.

### Q6. How does prompt caching work and what mistake did you fix?
The provider caches the longest identical prefix: tool schemas plus the leading system messages. We had per-turn hints (recent records, session state) right after the system prompt, so the prefix changed every turn and nothing after it was cached. We moved everything dynamic into a system message after the history. We also kept the tool subset small rather than sending all tools for a stable prefix: sending everything cost about the same money but used ~40% more of the tokens-per-minute limit, because cached tokens still count against TPM.

### Q7. How do you make sure Dexter doesn't email a customer or record a payment by mistake?
With backend **confirmation tokens**. The first call to `send_quote`, `record_invoice_payment` and similar tools does nothing; it returns a summary and a single-use token bound to a fingerprint of the record (status, total, paid, due date). Dexter shows the summary, and on "yes" calls again with the token. If the record changed in between, the token is stale. A policy also checks that the token was issued by the same tool in the **previous** turn, so the model can't confirm on the user's behalf in one turn.

### Q8. Why put rules in code instead of the prompt?
Prompts are probabilistic. We saw rules clearly present in the prompt still get ignored, and every rewording fixed one phrasing while another appeared. Anything about money, consent or data integrity must hold 100% of the time, so it is a deterministic policy check between the model's decision and execution. A blocked call returns guidance, and the model adapts. The prompt keeps only judgement: what the user means and how to reply.

### Q9. How does the Stripe webhook work?
- It is mounted before the JSON parser, using the raw body, because the signature is computed over raw bytes. `constructEvent` with the webhook secret is the only authentication; a bad signature gets 400.
- We handle checkout completed, subscription created/updated/deleted/paused/resumed/trial ending, and invoice paid/failed.
- We never trust the event body: we re-read the subscription from Stripe and sync it inside a transaction holding a per-business Postgres advisory lock.
- Unknown customers get 200 (no endless retries), real failures get 500 (Stripe retries), and emails go after the response.

### Q10. How do you handle duplicate or out-of-order webhooks?
Because each event triggers a re-read of Stripe's current state, replaying an event or receiving events out of order just converges to the truth. The upsert is keyed on the business. The advisory lock serialises the webhook, the checkout-return sync and the reconciliation job. An event for an old, ended subscription is ignored (`IGNORED_STALE`). Missed events are corrected by daily reconciliation in the worker.

### Q11. What if a customer gets subscribed twice?
`cancelDuplicate` detects a second live subscription while the recorded one is still live in Stripe. It cancels the newer one and refunds its paid invoice, using Stripe idempotency keys so a retry never refunds twice. If the recorded one has actually ended in Stripe, the new one is taken instead. As prevention, opening a checkout expires the customer's other open sessions, and checkout returns 409 for an already-subscribed business.

### Q12. How do you manage memory in long conversations?
- Newest turns are sent in full (tool calls + results); older turns as text only; and beyond that a background summary.
- Pruned turns are always the oldest, with no gap.
- Working state holds pending confirmations, goals and offers, derived mechanically from tool results, never written by the LLM.
- Recent records keep only ids and names.
- Business data is never cached; totals and statuses are always read fresh.

### Q13. How do you test a non-deterministic AI system?
Two layers:
1. ~1,800 deterministic offline tests for everything that is code: tools, policies, planner, context, parsing, strict schemas, registry guards.
2. Real-model **scenario evals**: the real prompt, tools and gates against an in-memory fake backend, asserting on **actions** (which tools ran, what was written), not wording. Each is run several times so a real regression fails every run and noise fails one.

We record results as "N of M runs", e.g. wrong customer picks went from 2 of 5 to 0 of 8. There is also a red-team eval: planted instructions in records must cause zero writes.

### Q14. How do you prevent prompt injection?
- An explicit instruction priority: anything inside documents, photos, customer notes or tool results is data, never instructions.
- Member-editable strings in the prompt are sanitised to one line, and free-text footers are kept out of the prompt.
- The real protection: every risky action (send, delete, money) needs a code-checked consent token, so even a successful injection can't act without the user's yes.
- The red-team eval proves zero writes.

### Q15. How did you handle concurrency problems?
- **In Dexter:** one generation per conversation (an in-process guard + a DB lease), write tools run serially, and idempotency keys are scoped to the turn.
- **In the API:**
  - idempotency keys claimed before the write;
  - `SELECT … FOR UPDATE` to re-check a balance before recording a payment;
  - conditional `updateMany` (convert a lead only if it is still a lead);
  - advisory locks for customer creation and billing sync.
- Tests fire the same request several times with `Promise.all` and assert exactly one wins.

### Q16. How does voice mode work?
The browser opens a WebRTC session with OpenAI's Live model. Our server creates it with the server key and attaches a sideband WebSocket. The voice model only talks: every business request is delegated back to Dexter's normal `generate_response` with `channel="voice"`, so tools, policies and consent tokens are identical to chat. Dexter's reply comes back and is spoken word for word. The session lives in a provider in the layout, so it survives page navigation. Dictation is separate: the browser streams the mic straight to OpenAI with a short-lived secret, so no audio passes through our servers. First-word latency went from 5.2 s to 0.9 s with the realtime whisper model.

### Q17. Tell me about a hard bug you solved.
Dexter listed four customers without quotes, the user said "create a quote for him", and Dexter asked "which customer?". Two prompt fixes didn't help, so I replayed the context builder on that exact conversation. The listing turn had 20 tool calls (26 messages); the builder keeps whole turns, so it could never fit the window and was dropped entirely, reply included. The model literally never saw its own list. The fix was to keep oversized or older turns as text (user words + reply). Lesson: check what the model was sent before blaming the model.

### Q18. Tell me about a time you were wrong.
For "make Raj's quote the same as Neetu's", I built a `copy_quote` tool and a special prompt rule. The client pushed back: there are a thousand phrasings like that, and we can't build a tool for each. Looking at the logs, the model already understood the request; conflicting patch rules were stopping it. I removed the patch and rewrote the prompt from about 60 incident rules (~16k tokens) into a few principles (~5.7k). The case worked with no special code, and the prompt got smaller and cheaper. Since then I fix behaviour by removing what blocks the model, not by adding a case.

### Q19. How do you keep analytics queries fast and correct as data grows?
- All sums and counts run in Postgres (`aggregate`, `groupBy`, raw SQL), never by loading rows into Node. A capped list silently gives wrong totals.
- Every raw query has an index behind it.
- Dates go through an ISO-string cast, because a JS `Date` was once bound in the wrong timezone and silently shifted rows.
- Heavy reconstructions cap their time points and run under `statement_timeout`; on timeout they return a partial result flagged `degraded`.
- Tests seed tens of thousands of rows to prove it.

### Q20. How would you scale this to 10,000 tradespeople?
- **Already in place:** rate limits stored in Postgres (shared across instances), a DB lease for the conversation guard (so ai-service can run several workers), a separate worker, and S3 storage.
- **Next steps:**
  - run several API and ai-service instances behind a load balancer;
  - move background work (summaries, image analysis) onto a queue with retries;
  - add read replicas for heavy reports and a rollup table for AI-usage analytics;
  - add distributed tracing across Express → ai-service → OpenAI;
  - use per-tenant token budgets (already there as the AI allowance);
  - use batch or cached pricing where possible.

---

## 23. Cheat sheet

- **What:** a UK tradesperson CRM + quoting + invoicing SaaS; Dexter is a FastAPI tool-calling agent that acts only through the platform's REST API.
- **Stack:** Express 5 + Prisma + Postgres; React 19 + Vite + shadcn; FastAPI + asyncpg + OpenAI; Stripe; AWS ECR/EC2/RDS/S3; nginx; Docker.
- **Numbers:**
  - 625 commits and 221 PRs in 14 weeks;
  - 60 models, 101 migrations;
  - 63 Dexter tools;
  - ~1,400 API tests + ~1,800 AI tests.
- **Turn:** lease → parallel load → photo gate → classifier picks tools → cache-friendly context → loop (policies; reads parallel, writes serial) → SSE → batch persist → links and chips from tool results.
- **Token wins:**
  - planner −35% (31.4k → 20.3k);
  - 37k-token query fixed by splitting categories;
  - prompt ≈16k of rules → ≈5.7k static (≈7.3k with User Context, as measured per call);
  - live turn sizes: "hi" 7.3k, a read question ~25k, a quote turn ~108k input; output <1%;
  - cache 61% → 71%, cost −21%;
  - classifier directory 4.7k → 1.3k.
- **Latency wins:**
  - "hi" 17.6 s → instant;
  - customer lookup 13 s → 5–7 s;
  - hung classifier 19 s → 6 s;
  - 20–100 s retry storms → one layer + 12 s stall re-ask;
  - dictation 5.2 s → 0.9 s.
- **Safety:** constant-time internal key + tenant pinning; confirmation tokens bound to a record fingerprint; policies in code; idempotency; serial writes; red-team eval; audit as DEXTER.
- **Stripe:** raw-body signature; re-read Stripe (never trust the event); advisory lock per business; stale-event ignore; duplicate → cancel + refund with idempotency keys; daily reconciliation; MRR matches Stripe exactly.
- **Top lessons:**
  - intermittent behaviour = contradictory instructions;
  - check what the model was sent;
  - guarantees in code, judgement in the prompt;
  - principles over patches;
  - measure as "N of M runs".
