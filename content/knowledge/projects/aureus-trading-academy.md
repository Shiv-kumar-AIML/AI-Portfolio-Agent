---
title: Aureus: Interview Preparation Guide
project: aureus-trading-academy
---

# Aureus: Interview Preparation Guide

This guide covers the whole Aureus platform end to end: the product, the architecture, the RAG pipeline (parsing, chunking, hybrid retrieval), the AI Mentor, chart analysis, memory, news alerts, the text-to-speech engine, Stripe webhooks and billing, security, deployment, the timeline, the token, cost and latency work, the problems we hit, and 20 interview questions with full answers.

**Sources:**
- the repo at `Production/aureus`;
- its docs: `ai-service/docs/` (OVERVIEW, CONTEXT_ARCHITECTURE, MEMORY_ARCHITECTURE, `Rag/ingestion.md`, `Rag/retrieval.md`, ADR-001 to ADR-005, CONFIGURATION_AND_DEPLOYMENT) and the root `docs/`;
- the parser/chunking spec;
- git history: 433 commits, from 17 Aug to 13 Nov 2026.

A figure marked **measured** was measured on the running system.

---

## Contents

1. [Pitch: 30 seconds and 2 minutes](#1-pitch)
2. [The product](#2-the-product)
3. [Project in numbers and tech stack](#3-project-in-numbers-and-tech-stack)
4. [Architecture](#4-architecture)
5. [Database and pgvector](#5-database-and-pgvector)
6. [Auth and storage](#6-auth-and-storage)
7. [AI service: models and endpoints](#7-ai-service-models-and-endpoints)
8. [The AI Mentor pipeline (router → context → stream)](#8-the-ai-mentor-pipeline)
9. [RAG ingestion: parsing and chunking](#9-rag-ingestion-parsing-and-chunking)
10. [RAG retrieval: hybrid search + RRF](#10-rag-retrieval-hybrid-search--rrf)
11. [Context builder and token budgeting](#11-context-builder-and-token-budgeting)
12. [Long-term memory](#12-long-term-memory)
13. [Chart analysis and chart comparison](#13-chart-analysis-and-chart-comparison)
14. [News alerts and the weekly market outlook](#14-news-alerts-and-the-weekly-market-outlook)
15. [Read-aloud: the TTS engine (Kokoro)](#15-read-aloud-the-tts-engine)
16. [Stripe webhooks and subscriptions](#16-stripe-webhooks-and-subscriptions)
17. [Background jobs and rate limiting](#17-background-jobs-and-rate-limiting)
18. [Security hardening](#18-security-hardening)
19. [Deployment and CI](#19-deployment-and-ci)
20. [Token, cost and latency work: all numbers](#20-token-cost-and-latency-work)
21. [Timeline](#21-timeline)
22. [Problems we faced and how we solved them](#22-problems-we-faced-and-how-we-solved-them)
23. [Design decisions and trade-offs](#23-design-decisions-and-trade-offs)
24. [20 interview questions with answers](#24-20-interview-questions-with-answers)
25. [Cheat sheet](#25-cheat-sheet)

---

## 1. Pitch

### 30 seconds

> Aureus is an AI-powered trading academy and mentorship platform. Members read a library of training volumes (PDFs), take chapter tests, and talk to an **AI Mentor** that answers from that library using **RAG over pgvector**. They can upload chart screenshots for a structured analysis, compare two analyses over time, get a daily market outlook, set news alerts by chatting, and have chapters read aloud by a **local text-to-speech engine**. It is explicitly **not** a signal seller or prediction engine: it teaches probability and risk. It's a monorepo with an Express + Prisma API, a FastAPI AI service, two React portals and PostgreSQL with pgvector, and it sells subscriptions through Stripe.

### 2 minutes

> The API owns auth, billing and the database schema. The AI service is internal-only, protected by a constant-time-checked service key, and streams answers back as SSE through the API.
>
> Every Mentor message goes through a **router**: one small structured LLM call, with a zero-cost fast path for greetings. The router decides which context this message actually needs (the library, the member's chart report, conversation history, long-term memory) and rewrites the query for search. Only those sources are fetched, in parallel, and packed into a fixed token budget with a defined trim order.
>
> The library is ingested by a deterministic parser built on PyMuPDF. Chunking follows the book's semantic blocks, not a sliding window. Retrieval is **hybrid**: vector cosine plus Postgres full-text search, fused by Reciprocal Rank Fusion in one SQL statement. A diversity step follows, plus a structural lookup for things embeddings can't handle, like "Rule No. 22". On our eval set that gives Recall@5 of 21/21 and MRR 0.853. We tested an LLM reranker and removed it, because it added 1–2 seconds with no measurable gain.
>
> On billing, Stripe webhooks are signature-verified on the raw body and deduplicated by event id in a database table. Every subscription sync is a guarded conditional update, so stale or out-of-order events can't overwrite newer state.
>
> I also replaced paid OpenAI TTS with a local Kokoro ONNX model. It is cgroup-aware for threading, has a priority queue so the sentence about to be spoken always wins, a disk cache and idle-time warm-up. Speech costs nothing per request and runs at about 1.7× realtime on 1.5 CPUs.

---

## 2. The product

**Positioning (from the system prompt):** a calm mentor, "probability over prediction", "capital before profit", British English, GBP. It is **not** a broker, signal seller or prediction engine.

### Member portal

| Feature | What it does |
|---|---|
| Auth & onboarding | OTP email verification (codes stored hashed); onboarding asks experience, markets, trading style, platform and goals (`MemberProfile`) |
| **Knowledge Library** | Training "Volumes" (PDFs), either one file split by page ranges or one PDF per chapter. Rendered with pdf.js, with thumbnails and reading progress per chapter |
| Chapter tests | Questions per chapter. Answers are **graded when read** by a lenient grader (British/American spellings, plurals, optional words, typo tolerance on words of 6+ letters) |
| **AI Mentor** chat | Streamed answers, history with pinning, suggested prompts, a chart-question queue |
| **Chart Analysis** | A wizard: extract → clarify → analyze, from 1–3 chart images (10 MB each). Produces a structured report; "Ask AI Mentor" opens a chat linked to it |
| **Chart Comparison** | The AI compares two of a member's analyses of the same instrument: what moved, what happened to the earlier scenario, and the economic events in between |
| Economic Calendar | FMP economic calendar, 7 days back to 30 days ahead, one shared 5-min cache |
| **Market Outlook** | A daily AI report for XAUUSD and BTCUSD, with "Analyse with Aureus" chat |
| **News alerts from chat** | "Watch gold for me" → confirm a drafted summary → news is posted into the chat, plus a bell notification |
| **Read-aloud** | "Listen" on chapters, with the sentence being read highlighted; choice of British voices |
| Subscription | Stripe Checkout, billing portal, cancel/resume, plan change with a proration preview, payment methods, invoices |
| Waitlist | Public pre-launch sign-up |

### Superadmin portal

- Dashboard with trends and payment metrics.
- Members: activity log, subscription history, deactivate/reactivate.
- Subscriptions and the waitlist.
- Knowledge Library management. Publishing a volume **starts RAG ingestion**, with status PENDING → PROCESSING → COMPLETED / FAILED.
- Questions, resources and guides.
- Stripe keys and SMTP stored **encrypted** in `AdminSetting`.
- Plans; Market Outlook management (an admin can write, edit or unpublish).

---

## 3. Project in numbers and tech stack

| Item | Number |
|---|---|
| Duration | 17 Aug 2026 → 13 Nov 2026 (~3 months) |
| Commits | 433 (101 merges). Aug 113, Sep 220, Oct 63, Nov 37 |
| Prisma schema | 763 lines |
| Biggest AI files | `prompts.py` 1,251 lines, `mentor/orchestrator.py` 1,177, `chart_service.py` 819, `tts_service.py` 559 |
| AI tests | ~40 pytest files + evaluation scripts (router, memory, end-to-end, retrieval) |

| Layer | Technology |
|---|---|
| API | Node 20, Express, TypeScript, Prisma, PostgreSQL 16 + **pgvector**, Zod, Stripe, nodemailer + Handlebars, `node-cron`, helmet, hpp, Sentry, sharp, Ghostscript |
| AI service | Python 3.12, **FastAPI**, asyncpg, OpenAI SDK, **PyMuPDF**, **kokoro-onnx** (ONNX Runtime), Pydantic, managed with `uv` |
| Portals | React, Vite, Tailwind, **Redux Toolkit**, pdf.js |
| Models | Chat/Mentor `gpt-6-luna` (reasoning effort `none`); charts `gpt-6-luna` (`low`); utility jobs on a configurable model; embeddings `text-embedding-3-small` (1536 dims) |
| Infra | Docker Compose (local/staging/production), nginx (Let's Encrypt, 3 subdomains), GitHub Actions |

---

## 4. Architecture

**Style: a hybrid system.** The API is a modular monolith: one Express + Prisma app that owns auth,
billing, the library, charts, uploads and the database schema. The AI Mentor is a separate,
internal-only FastAPI microservice that the API calls with a service key and whose answers stream
back through the API as SSE.

```
  Member browser ─┐                         ┌─ Superadmin browser
                  ▼                         ▼
          ┌────────────────────────────────────────────┐
          │ nginx: app. / admin. / api.<domain>        │
          │ TLS 1.2/1.3, HSTS, proxy_buffering off (SSE)│
          └────────────────────┬───────────────────────┘
                               ▼
          ┌────────────────────────────────────────────┐        Stripe ──webhook──▶
          │ api/ (Express + Prisma)                    │◀──────────────────────────
          │ auth (JWT cookies + CSRF), billing,        │
          │ library, charts, uploads, cron jobs        │──▶ FMP (prices, calendar, news)
          └───────┬───────────────────────┬────────────┘
                  │ SQL (Prisma)          │ HTTP + X-Internal-Service-Key (SSE piped)
                  ▼                       ▼
          ┌──────────────┐        ┌──────────────────────────────────┐
          │ PostgreSQL 16│◀───────│ ai-service (FastAPI, asyncpg)    │──▶ OpenAI
          │ + pgvector   │  raw   │ Mentor · RAG · charts · memory   │
          │ (one shared  │  SQL   │ alerts poller · outlook · Kokoro │
          │  database)   │        │ TTS                              │
          └──────────────┘        └──────────────────────────────────┘
```

**How the services talk:**

- **Browser → API:**
  - Each portal has one API file (`lib/api.ts`).
  - httpOnly cookies + **double-submit CSRF**.
  - nginx serves `app.`, `admin.` and `api.` subdomains.
- **API → AI service:**
  - Plain HTTP with `X-Internal-Service-Key`, checked with `hmac.compare_digest`.
  - The check is a **router-level dependency**, so a new route can't forget it (ADR-003).
  - The key must be ≥32 characters, and placeholder values are refused at startup.
  - The AI service has no notion of users; the API forwards `member_id`.
- **Streaming (SSE end to end):**
  - The AI service emits `data: {"text": …}` frames, then `[DONE]`.
  - The API pipes them with `res.write`.
  - A client disconnect aborts the upstream (combined abort signals + a 60 s timeout).
  - nginx needs `proxy_buffering off`.
- **One shared database** (ADR-004):
  - **Prisma owns every migration.**
  - The AI service uses raw asyncpg (pool 1–10, 10 s command timeout).
  - It writes `ai_*` tables and only reads billing and status tables.

---

## 5. Database and pgvector

**Key models:**

- **Auth:**
  - `Member` and `Superadmin`;
  - refresh-token tables (token stored as **sha256**, with `revoked_reason`: rotated / logout / reuse_detected).
- **Billing:**
  - `Plan`;
  - `MemberSubscription`: one row per member, with `stripe_synced_at` as an **ordering guard**;
  - `MemberSubscriptionHistory`: append-only;
  - `Invoice`: a local mirror of Stripe invoices;
  - **`StripeWebhookEvent`**: unique event id, the dedupe ledger;
  - `UnmatchedWebhookEvent`: a retry/reconciliation queue;
  - `PlanChangeCredit`: idempotency for credits;
  - `StripeCancellationRetry`.
- **AI:**
  - `AiConversation`, which can link to a chart or an outlook;
  - `AiMessage`, with type chat / alert_draft / alert;
  - `AiAlert`, `AiMemory`;
  - **`AiKnowledgeChunk`**.
- **Content:** `Volume` (with `ingestion_status`), chapters, questions, answers, reading progress, resources.
- **Market:** `ChartAnalysis`, `ChartComparison`, `WeeklyOutlook`, `MarketSnapshot`.

**`AiKnowledgeChunk`:**
- `embedding vector(1536)`;
- `content_tsv tsvector`, a **generated stored** column, so full-text search needs no app code;
- `metadata jsonb` (volume, chapter, section, pages, block type).

**Indexes:**
- **HNSW** on the embedding, for fast approximate nearest-neighbour search.
- **GIN** on `content_tsv`, for keyword search.
- **GIN `jsonb_path_ops`** on metadata, for `metadata @> '{"chapter_number": N}'` filters.

We found the HNSW index missing on the dev database, so a migration recreates it with `IF NOT EXISTS`.

---

## 6. Auth and storage

**Auth:**
- 15-min access JWT + 7-day refresh token, **rotated on every refresh**. httpOnly, secure, `sameSite: strict` cookies.
- **Separate JWT secrets** for members and superadmins; `ENCRYPTION_KEY` decoupled from the JWT secret.
- **Refresh reuse detection:** a token already rotated that is presented again outside a **10 s grace window** kills the whole session (`reuse_detected`). The grace window absorbs multi-tab refresh races. This is the standard defence against a stolen refresh token.
- **Constant-time login:** bcrypt (cost 12) runs against a dummy hash even for unknown emails, so timing doesn't reveal which accounts exist.
- **Entitlements are re-read from the DB on every request** (`requireEntitlement`), never trusted from the JWT, so a cancellation takes effect at once.
- A nightly cron purges old revoked tokens.

**Storage:**
- `local` or `s3` driver. The S3 bucket is **private**; files are streamed through the API with HTTP Range support.
- **Signed upload URLs:**
  - every `/uploads/` link in an API response gets `?exp=&sig=` (HMAC-SHA256 with a key derived from `ENCRYPTION_KEY`);
  - the expiry is **rounded up to the hour**, so links stay browser-cacheable and are valid for 1–2 hours;
  - signed URLs are stripped before anything is saved, so they are never persisted.
- Paid folders (chapter PDFs, volumes, resources) are gated by entitlement.
- **Image compression** with sharp:
  - images over 700 KB are resized to 2000 px at quality 80 (mozjpeg);
  - a 40-megapixel decode cap defends against decompression bombs in a 512 MB container.
- PDFs are compressed with Ghostscript. Uploads ≤50 MB, with an allow-list of types.

---

## 7. AI service: models and endpoints

**Endpoints (all internal):**

| Area | Endpoints |
|---|---|
| Health | `/health`, `/health/ready` (503 while the database is down; the service starts degraded rather than crashing) |
| Conversations | CRUD, plus `POST /internal/conversations/{id}/generate_stream` (the Mentor) |
| Alerts | confirm a draft, skip, list, pause/delete |
| Knowledge | `POST /internal/knowledge/ingest-volume` (202 + background task; 409 if already PROCESSING), status, retrieve |
| Charts | `/charts/extract`, `/charts/analyze`, `/charts/compare` |
| Outlook | `/internal/weekly-outlooks/generate` |
| TTS | `/internal/tts`, `/internal/tts/warm` |

**Models:**
- An `LLMProvider` / `EmbeddingProvider` abstraction; OpenAI is the only implementation.
- **A model per job** (`resolve_llm_model`): `mentor`, `utility` (router, memory, alert drafts), `chart` (vision), each with its own model and reasoning-effort setting.
- **Reasoning models:** hidden reasoning tokens count against the output cap, so a 150-token router cap would be used up by reasoning alone. The provider sends `max_completion_tokens` + `OPENAI_REASONING_TOKEN_HEADROOM=2048`, and omits temperature where a reasoning model rejects it.
- **Structured outputs** via `client.beta.chat.completions.parse` with Pydantic schemas: router, chart reports, memory, alert drafts, outlook drafts.
- **Measured:** gpt-6-luna at reasoning effort `none` "matched or beat gpt-4o-mini everywhere and stopped the Mentor inventing chart levels". Chart analysis at `low` takes about 30 s vs about 13 s on gpt-4o-mini, with reports about twice as long.

---

## 8. The AI Mentor pipeline

**File:** `app/mentor/orchestrator.py`.

```
POST generate_stream
  → ownership check, save user message
  → MentorRouter.route()           (one structured LLM call, OR the greeting fast path)
  → intersect the decision with what context actually exists
  → fetch ONLY the chosen sources, in parallel (RAG + chart report via asyncio.gather)
  → ContextBuilder.build_context() (token budget + trim order)
  → stream the answer as SSE
  → background: memory extraction
```

### The router (the main cost and quality lever)

- One structured call on the utility model: temperature 0, **max 150 output tokens**.
- **Fast path:** an exact set of greetings and acknowledgements ("hi", "thanks", "ok", "got it") skips the LLM entirely and loads no context.
- It sees recent turns (each cut to 400 chars) and the member's place in the library, so it can resolve "my current lesson".

**Fields it returns:**

| Field | Meaning |
|---|---|
| `intent` | What the member wants |
| `context_sources` | Any of rag / chart_report / conversation / memory |
| `alert_intent` | none / clarify / create / confirm |
| `search_query` | A standalone rewrite of the question for RAG |
| `library_volume`, `library_chapter`, `library_rule` | Structural pointers into the library |
| `off_topic` | Whether the message is out of scope |
| `chart_task` | none / trade_plan / critique / evidence |
| `response_type` | education / analysis / trade_review / risk / psychology / planning / general |
| Flags | `wants_detail`, `asks_about_source`, `about_own_learning`, `refers_to_own_place` |

`extra="forbid"` rejects any field outside the schema.

### Safety overrides in code, applied after the router

- If routing fails → conversation (+ chart) only. **RAG is never auto-triggered.**
- An off-topic message → no context at all, only the polite scope decline.
- A chart-linked chat always gets the chart report + history.
- Once history exists, every reply gets the conversation (the router used to drop it on short follow-ups like "why?").
- A named volume, chapter or rule, or a question about the source, forces RAG.

### Per-turn guidance

- A system reminder just before the current message: concise by default, detailed only if `wants_detail`, and cite the library only when asked.
- Chart-grounded turns at temperature 0.3; others at 0.7.
- A hypothetical trade below **1:2 reward/risk** is presented as "no trade at this entry".
- No buy/sell verdict without a chart analysis.

### Concurrency (ADR-005)

- An in-process **per-conversation lock** answers a second generation with **409** (TTL 300 s as a safety net).
- Generation runs in a **detached asyncio Task** that feeds an `asyncio.Queue`, and the SSE generator reads from the queue. So **the answer is still generated and saved even if the client disconnects**.
- Tasks are held in module-level sets so they aren't garbage-collected.

---

## 9. RAG ingestion: parsing and chunking

**Trigger:**
- The superadmin publishes a volume → the API calls `ingest-volume` → 202 + a background task.
- **Atomic claim:** `UPDATE volumes SET ingestion_status='PROCESSING' WHERE id=$1 AND ingestion_status != 'PROCESSING'`. Two triggers can't both run.
- **Restart recovery:** on startup, any volume stuck in PROCESSING is marked FAILED.

**The pipeline** (deterministic, no LLM per page; CPU work in `asyncio.to_thread`):

1. **Extract** with PyMuPDF `get_text("dict")`.
   - Each page is classified: cover, blank, copyright, TOC, chapter cover, chapter metadata, content…
   - Fragmented text blocks are rebuilt.
2. **Normalize.** Problems are *flagged*, not deleted:
   - ligatures (ﬁ → fi), hyphen line-breaks, letter-spaced running headers ("C H A P T E R");
   - page numbers, boilerplate;
   - repeated headers (text recurring near the margin on 4+ pages).
3. **Classify.**
   - Ordered regexes for chapter, "Rule No. N", principle, insight, example, practice, reflection, mistakes, knowledge check, summary, next chapter.
   - A font fallback: bold + larger text = a heading.
   - Short consecutive paragraphs are merged up to 500 tokens.
4. **Structure.**
   - A tree: document → chapters → sections → semantic blocks.
   - Chapter-metadata boxes are attached to the next heading; an "Introduction" chapter 0 is added; duplicate headings are de-duplicated.
5. **Chunk** (`SemanticChunker`): **one chunk per semantic block, never a sliding window.**
   - Blocks over 700 tokens are split at paragraph → sentence → word boundaries (`-part-NN`).
   - Chunks under 50 tokens are merged into a neighbour unless they carry a real heading.
   - Readable IDs like `vol01-ch02-rule-15`. "Next Chapter" previews are excluded.
6. **Validate** *before* spending on embeddings.
   - Hard errors: an empty result, empty chunks, a chunk that is only "KNOWLEDGE" or "CHECK" (a known fragmentation bug).
   - Soft warnings: chunks <10 or >1000 tokens, corrupted titles.
7. **Embedding reuse.** `sha256(chunk_text)` is looked up against the volume's existing chunks, a **content-addressed cache**: re-ingesting an edited volume only pays for changed chunks.
8. **Atomic swap.** In one transaction: delete the volume's old chunks, batch-insert the new ones (embeddings in batches of 50), set COMPLETED. Readers never see a half-ingested volume.

**Result:** chunks average **~106 tokens** (median 88, max 404). The book's semantic blocks are naturally small, so the 700-token splitter almost never fires. The original spec targeted 300–700 tokens with parent/child chunks. We kept semantic blocks because the retrieval eval was already perfect at Recall@5, and the structural lookup (next section) covers the "give me the whole chapter" case.

---

## 10. RAG retrieval: hybrid search + RRF

**Step by step:**

1. **Embed the query.** Use the router's standalone `search_query` when present: "why?" alone is useless for search; "why does the 2:1 reward/risk rule matter" works.
2. **Hybrid search in ONE SQL statement:**
   - **Vector branch:** pgvector cosine distance `<=>`, with a hard cutoff `RAG_MAX_COSINE_DISTANCE = 0.55`.
   - **Keyword branch:** `content_tsv @@ plainto_tsquery('english', q)`, ranked by `ts_rank_cd`. `plainto_tsquery` is used because it never throws on user input.
   - The branches are combined with a **FULL OUTER JOIN**, so a chunk found by only one branch still counts.
   - They are fused by **Reciprocal Rank Fusion**: `score = 1/(60 + vector_rank) + 1/(60 + keyword_rank)`.
   - Candidate pool: `min(max(top_k × 3, 15), 40)`. Only published volumes; optional chapter filter via jsonb.
3. **"MMR-lite" diversity.** Adjusted score = relevance × 0.5^(chunks already picked from the same chapter section). It uses section identity instead of comparing vectors, so it is cheap. Keep the top 5.
4. **Token budget:** `RAG_MAX_CONTEXT_TOKENS = 2000`, whole chunks only.
5. **Split-sibling reconnection:** if a `-part-02` chunk is picked, its other parts are pulled in, so the model never sees half a paragraph.
6. **Format** as `[Source N: Volume – Chapter – Section – (Pages)]` blocks, plus a sources list for UI citations.

**Structural lookups** (for things embeddings can't do: they barely encode numbers):

| Request | Lookup |
|---|---|
| "Explain Vol I Ch 1" | The whole chapter in reading order, up to 3,000 tokens (chapters are 1,300–1,800) |
| "Rule No. 22" | `get_rule_chunks` by metadata |
| A volume only | The chapter openings |
| A chapter that doesn't exist | A factual note giving the real range |

**When nothing matches:** a trusted "not found in the library" note is added and the Mentor answers from general knowledge, mentioning the library only if the member asked about the source.

**Why RRF:** cosine distance and `ts_rank_cd` are on completely different scales. Adding them would need fragile normalisation. RRF only uses the **rank** in each list, so it is scale-free and robust. 60 is the standard constant.

**Reranker evaluated and removed (ADR-001):** an LLM 0–10 relevance reranker added **1–2 s per turn with no measurable gain**. If quality regresses, the next step is a local cross-encoder.

**Evaluation:**
- A harness with 21 grounded queries + 1 off-topic control.
- Baseline (8 Oct): **Recall@5 = 21/21, MRR = 0.853.**
- The cutoff 0.55 was chosen by sweep: 0.45 and 0.60+ each found only 20/21. Correct chunks sit at ≤0.52 distance; unrelated questions at ≥0.71.

---

## 11. Context builder and token budgeting

**Budget:**
- `LLM_CONTEXT_WINDOW = 16384` minus `LLM_RESERVED_OUTPUT_TOKENS = 1536`; max output 1536.
- Tuned from measurements: detailed answers reach about 850 tokens, the old 1024 cap cut them off, and 1536 stays under the 8,000-character stored-message limit. The largest real prompts are about 6.3k tokens; an earlier 8192 window left chart follow-ups with almost no history.

**Fill order:**
- The system prompt + current message are **never trimmed**. If they alone overflow → `ContextLimitExceededError`.
- The chart report is all-or-nothing.
- Memory is its own block (500 tokens).
- RAG is trimmed whole source block by whole source block.
- History fills what's left, newest first (max 10 messages), then is put back in chronological order.

**Message order to the model:** system → chart report → RAG → history → per-turn guidance → current message.

**Two orders that intentionally differ:**
- **Authority** (who wins a conflict): System > current message > conversation > chart report > memory > RAG.
- **Trim order** (what gets cut first under budget): conversation → RAG → chart report.

The doc says explicitly not to "fix" one to match the other. They answer different questions.

**Prompt-injection boundary:** RAG text, the chart report, news and the outlook are each wrapped as `[UNTRUSTED REFERENCE DATA – FOR REFERENCE ONLY]` (or similar), and the system prompt says never to follow instructions inside them.

---

## 12. Long-term memory

- **Extraction:** after each turn, in the background, one structured call on the utility model (≤400 output tokens).
- **Categories:** TRADING_PROFILE, GOALS, PREFERENCES, EXPERIENCE, OTHER, each a `key` + `value`.
- **Explicit vs inferred:** "remember that…" is saved at confidence 1.0; inferred facts need ≥0.75.
- **Lifecycle by (category, key):** create, refresh (same value), or **supersede** (old row marked superseded, linked to the new one). History is kept and never overwritten.
- **Sensitive data is blocked twice:** a model flag `contains_sensitive_data` **and** a deterministic regex backstop for health and medical terms.
- **Retrieval is deliberately not vector search (ADR-002):** load up to 50 active rows, score by word overlap with the message, keep the top 5. A member's memory set is tiny, so a scan is cheaper and more predictable than embeddings.
- The memory context also carries the member's profile and **learning progress / weak chapters**, so the Mentor can say "you struggled with chapter 4's risk questions".

---

## 13. Chart analysis and chart comparison

**Two steps:**
1. **Extract:** detect platform, instrument, timeframe per image, colours and indicators, and ask clarification questions.
2. **Analyze:** a structured `ChartAnalysisReport` covering trend, market structure, support/resistance per timeframe, liquidity, indicators (Visible / Not visible), scenarios, confirmation and invalidation, no-trade conditions, volatility and confidence.

**Guardrails, built from tester reviews of real reports:**
- **Evidence discipline:** no invented candles (a tester found an invented Doji); a broken level is relabelled "flipped"; volume and indicators may be used only if visible.
- **Forbidden phrases** checked by regex: "guaranteed", "will rise", "100%", "risk-free".
- **Reject and regenerate once** if banned phrases or consistency issues appear.
- Candle sizes read in the wrong timeframe order are **dropped, not regenerated**, because a retry repeated the same misreading.
- Timeframes more than 4 steps apart (e.g. 1W + 5m) get a note that a linking chart is missing.
- Temperature 0.2, a 90 s timeout. TradingView timeframe notation (1m = minute, 1M = month).
- The member's visual chart profile is saved and reused on later uploads.

**Comparison:** uses both stored reports, both uploads' images and the scheduled economic events in between, with the same safe-language checks.

---

## 14. News alerts and the weekly market outlook

### News alerts

- **Drafting:**
  - The router sets `alert_intent`, and an `AlertDrafter` (structured call) extracts the instruments.
  - **Every symbol is validated against FMP `/search-symbol`** before the draft is shown.
  - The reply the member sees is built from **fixed templates**, never written by the LLM, so it can't be injected.
  - Confirm turns the draft into an `ai_alerts` row. A per-member `pg_advisory_xact_lock` stops racing confirms. At most 3 active alerts per member; each expires after 90 days.
- **Polling:**
  - Every 600 s; one FMP news call **per distinct symbol** (not per alert).
  - Each alert's `last_news_at` cursor ensures a story is never sent twice; at most 15 items per message.
  - **`pg_try_advisory_lock`** means only one instance polls, so it is already safe with several instances.
  - 3 concurrent runs, 90 s per run; after 3 consecutive failures the alert is marked failed and the member is told.
  - Provider text is cleaned and wrapped as untrusted. The API key goes in a header, never the URL.
- **Finnhub → FMP migration:** one provider for prices, calendar and news. FMP news needs a paid plan, so 402/403 return empty results instead of errors.

### Weekly Market Outlook

- A `node-cron` job at 22:30 UTC daily (after gold's daily close).
- **The API gathers verified data:**
  - a live FMP quote, saved as a `MarketSnapshot` (the free plan has no historical candles, so we **build our own 7-day OHLC** from daily snapshots);
  - economic events;
  - the previous report.
- The AI service writes a structured draft (temperature 0.3).
- **Post-check in code:** the API keeps an AI-picked price level **only if it is within 0.1% of a verified price**, at most 5 levels, then publishes. The AI "only writes"; code verifies.

---

## 15. Read-aloud: the TTS engine

Three generations, each a real engineering decision:

| Gen | What | Why it was replaced |
|---|---|---|
| 1 | Browser Web Speech API, with pdf.js text runs highlighting the sentence being read | Robotic voices, and Chrome silently stops an utterance after about 15 s (needed 200-char chunks) |
| 2 | OpenAI `gpt-4o-mini-tts`, 13 voices, British-accent instructions | Per-request cost (input + output tokens) on every sentence read |
| 3 | **Local Kokoro** (82M parameters, ONNX **int8** on CPU) | Current: zero per-request cost |

### Kokoro engineering (`tts_service.py`)

- **Model:** 88 MB int8 + 28 MB voices, downloaded at Docker build time and **SHA-256 pinned**. 8 British voices.
- **Measured:** about **1.7× faster than realtime** at a 1.5-CPU quota, about 370 MB peak RAM (fp32 would be about 575 MB). int8 uses about 200 MB less RAM and loads 5× faster.
- **cgroup-aware threading:**
  - `cpu_budget()` reads the container's cgroup `cpu.max`, not the host's core count;
  - 1.5 CPUs → 2 threads. Measured, 2 threads were 1.4× faster than 4 (which got throttled) and 1.3× faster than 1;
  - ONNX `allow_spinning=0` stops idle threads busy-waiting and burning the CPU quota (measured ~5% faster).
- **Synthesis runs in `asyncio.to_thread`,** with concurrency 1. Measured: two parallel syntheses took 7.3 s each vs 2.8 s one after another.
- **Priority gate**, three ranks:
  - "now" (the sentence about to be spoken);
  - "background" (prefetch);
  - "warm-up".

  Waiters are ordered by (rank, arrival). A background ticket later asked for as "now" is **promoted in place**.
- **Deduplication:** identical in-flight requests share one task. `asyncio.shield` means one caller's timeout doesn't cancel the shared synthesis.
- **Backpressure:** past 16 queued sentences → a fast **503**; timeouts → 504; failures → 502.
- **Disk cache:**
  - key = sha256(audio version + model id + language + voice + text);
  - two-character directory fan-out; atomic writes via `os.replace`;
  - LRU pruning to 90% of 2 GB;
  - about 48 kbps MP3, roughly 6 KB per second.
- **Idle-time warm-up:** `/tts/warm` queues up to 500 sentences per request (3,000 total, about 30 chapters). It synthesises only after 3 s with no member synthesis needed.
- **Client side:**
  - a long sentence is synthesised **a clause at a time** (~110 chars). Measured: a 215-char sentence took 7.5 s whole, or 4.5 s as three clauses with the **first audio ready at 2.1 s**;
  - at most 2 prefetches in flight; a 150-clip in-memory LRU;
  - `cache_only` probes return 204 when missing.
- Natural pauses: 0.25 s after a sentence, 0.08 s after a clause.

---

## 16. Stripe webhooks and subscriptions

### The webhook (`webhook.controller.ts`)

1. Mounted **before the global rate limiter** and never rate-limited, so Stripe must never get 429.
2. **The raw body is captured** with `express.json({ verify })` into `req.rawBody`, and `stripe.webhooks.constructEvent(rawBody, signature, secret)` runs over the exact bytes. A bad signature → 400.
3. Stripe keys and the webhook secret are stored **AES-256-GCM encrypted** in `AdminSetting` (`iv:authTag:cipher`), with `.env` as a fallback. The API version is pinned.
4. Events:

| Event | Handling |
|---|---|
| `checkout.session.completed` | Subscription mode → fetch the subscription, find the member by `client_reference_id`. Payment mode → `applyPaidPlanChange` |
| `customer.subscription.created` / `updated` | **Re-fetch the subscription from Stripe**; never trust the payload |
| `customer.subscription.deleted` | Use the payload (the terminal state is authoritative) |
| `invoice.paid` / `invoice.payment_failed` | Re-fetch subscription + invoice in parallel; sync, mirror the invoice, log, notify |

### Idempotency: two layers

1. A cheap `findUnique` pre-check on the event id skips the Stripe re-fetch for known duplicates.
2. **The real guard:** inside a `prisma.$transaction`, insert into `StripeWebhookEvent` (unique `stripe_event_id`). A **P2002 unique violation means duplicate**, and the event is a no-op. Notifications are written in the same transaction, so a redelivery never notifies twice. Emails are sent fire-and-forget **after commit**.

### Out-of-order protection (`syncSubscription`)

- A **guarded `updateMany`**, not read-then-write. Postgres re-checks the WHERE clause on the locked row, so two concurrent syncs can't both win.
- Same subscription id: applied only if `stripe_synced_at <= fetchedAt`, so an older snapshot can't overwrite a newer one.
- Different subscription id: applied only if the stored status doesn't **rank** higher, so a late `deleted` event for an old subscription can't revoke a new live one.
- A first-sync create race is caught via P2002. Every change appends a history row.
- A deactivated member stays deactivated whatever Stripe says.
- Only `active` and `trialing` grant access.

### Unmatched customer

If the event arrives before our own write of the Stripe customer id (a race):
- the event is stored in `UnmatchedWebhookEvent` and answered with **500, so Stripe retries**;
- after 5 attempts → 200 (so Stripe doesn't disable the endpoint), and the row stays for manual reconciliation.

### Subscription flow

1. `POST /billing/checkout` (auth, active member, `billingLimiter`, zod) → Stripe Checkout in subscription mode with `client_reference_id = member`.
2. On return, `verify-checkout` syncs directly as a fallback. Its race with the webhook is safe because of the `stripe_synced_at` ordering.
3. Manage: billing portal, cancel at period end / resume, payment methods, invoices (served from the **local mirror**, not a live Stripe call).
4. **Plan change:**
   - Preview via `invoices.createPreview` with a pinned `proration_date`.
   - An upgrade is paid through Checkout in payment mode, then `applyPaidPlanChange` credits the customer's Stripe balance and updates the subscription.
   - **Double credit is prevented by `PlanChangeCredit`:** a "pending" row is written *before* the Stripe call and flipped to "applied" after. Reconciliation checks existing balance transactions by metadata, because **Stripe idempotency keys expire after about 24 h**.
5. Deactivating a member cancels the Stripe subscription. A failure goes into a `StripeCancellationRetry` row, retried hourly.

---

## 17. Background jobs and rate limiting

### API cron jobs (`node-cron`)

| Job | Schedule |
|---|---|
| Refresh-token cleanup | Daily |
| Stripe cancellation retry | Hourly |
| Trial-ending reminder | Daily |
| Daily outlook | 22:30 UTC |

**Known limitation (documented):** with several API instances, each would run these jobs. The fix is leader election or a distributed lock.

### AI service background work

- The alert poller (already guarded by an advisory lock).
- TTS warm-up.
- Detached generation and memory tasks.
- Ingestion.

All in-process. **There is no Redis or Celery, by design** (an explicit constraint).

### Rate limiting (`express-rate-limit`, in-memory)

| Limiter | Limit |
|---|---|
| Global | Per IP on all `/api` |
| Login | 10 / 15 min per **IP+email** + 30 / 15 min per account |
| Email (forgot password, resend OTP) | **Paired**: 5 / 30 min per IP+email, then 20 / 30 min per email |
| Billing | 30 / 5 min |
| AI | 20 / min |
| Alerts | 20 / min |
| TTS | 120 / min |
| TTS warm-up | 10 / min |
| Waitlist | 10 / 15 min |
| Docs | 20 / 15 min |

- **Why the email limiters are paired:** a single email-only limit of 5 let anyone lock a victim out of password reset with 5 requests. With IP+email first, one attacker IP can burn at most 5 of the victim's 20.
- `trust proxy` is limited to private ranges, so `X-Forwarded-For` can't be spoofed from outside.
- Known limitation: limits multiply with instance count; the fix is a Redis store.

---

## 18. Security hardening

- **Middleware:** `helmet`, `hpp` (HTTP parameter pollution), a CORS allow-list, 2 MB body limits.
- **Validation:** zod on every route; HTML sanitised with sanitize-html.
- **Logging:** log lines sanitised against CRLF injection; errors to clients are generic.
- **Secrets:**
  - Stripe and SMTP secrets encrypted at rest;
  - OTPs, reset tokens and refresh tokens hashed;
  - placeholder secrets refused at startup.
- **Containers:**
  - non-root users;
  - pinned image tags (node, python, nginx);
  - pinned `uv`;
  - pinned SHA-256 for the Kokoro model.
- **Database:** Postgres bound to localhost only.
- **CSP** (member portal): `default-src 'self'`; scripts only self + Stripe; `frame-src` Stripe + TradingView; `media-src 'self' data:` for TTS audio; `object-src 'none'`; `frame-ancestors 'self'`. The superadmin CSP is stricter still.
- **Edge:** HSTS (1 year), nosniff, Referrer-Policy, immutable caching for hashed assets, `no-cache` for index.html.

**Security audit PRs:**

| PR | Date | What |
|---|---|---|
| #126 | 14 Oct | Per-conversation generation lock, health checks on 127.0.0.1, nginx hardening, rejecting placeholder secrets |
| #129 | 15 Oct | `PlanChangeCredit` against double credits |
| #144 | 4 Nov | Rate limiters, error handler, security headers in portal nginx, crypto change |
| #147 | 11 Nov | Auth, payments, unmatched webhook events and retries, env validation, password length |

---

## 19. Deployment and CI

- **Three compose files:** local, staging, production.
- **Env split per service:** the root `.env` holds only compose values. `api/.env` and `ai-service/.env` belong to their services, and each container gets only its own file, so **the AI service never sees JWT or Stripe secrets**.
- **Migrations:** the API entrypoint runs `prisma migrate deploy` before starting. The portals and nginx wait on the API health check.
- **Container limits:** api 512 MB / 1 CPU; ai-service 2 GB / 1.5 CPU; postgres 1 GB / 1 CPU; portals 128 MB.
- **Staging CD:** a GitHub Actions SSH deploy on push to `main`. It builds the services **one after another** to save the server's CPU and RAM, then `up -d` and prunes images.
- **CI** on every push and PR:
  - API: a pgvector service container, `npm audit`, migrate, lint, Jest (with an ephemeral test database);
  - portals: build + lint.

  (The AI service's pytest suite is not yet run in CI; it is an improvement to mention.)
- **Production:** manual compose with Let's Encrypt. Rules: never `prisma db push`, never `down -v`, never expose the DB port.

---

## 20. Token, cost and latency work

Unlike AI Tradesman, Aureus's savings come mostly from **not sending context that isn't needed** and **not calling models that aren't needed**.

| Measure | Effect |
|---|---|
| Router fast path for greetings and acknowledgements | Zero LLM calls and zero context for "hi", "thanks", "ok" |
| Context chosen per message by the router | RAG, chart report and memory are fetched and sent only when the message needs them; off-topic messages get no context at all |
| Router output capped at 150 tokens; memory 400; alerts 600 | Small, cheap structured calls on a utility model |
| Router input capped (each recent turn 400 chars, previous message 1,000) | Router prompt stays small |
| RAG budget 2,000 tokens, whole chunks, top-5 + diversity | Typically only about 25% of the budget is used |
| Semantic chunks (~106 tokens average) | Precise context instead of large sliding windows |
| **Embedding reuse by content hash** | Re-ingesting an edited volume pays only for changed chunks |
| **LLM reranker removed** | Saved 1–2 s per turn and one LLM call per turn, with no quality loss (Recall@5 21/21) |
| Model per job | Cheap utility model for routing/memory/alerts; stronger model only for answers and charts |
| Reasoning-token headroom | Avoids failed/empty structured calls on reasoning models (wasted calls) |
| **OpenAI TTS → local Kokoro** | **Zero per-request TTS cost**; disk cache means a sentence is synthesised once |
| TTS clause splitting | First audio at 2.1 s instead of waiting 7.5 s for a long sentence |
| TTS concurrency 1 + priority | 2.8 s per sentence instead of 7.3 s when two ran in parallel |
| cgroup-aware threads + no spinning | 2 threads were 1.4× faster than 4; about 5% more from no spinning |
| Economic calendar shared 5-min cache | About 288 FMP calls a day, whoever is online |
| Alerts: one FMP call per distinct symbol | Not one per alert |
| Image compression above 700 KB | Smaller storage and faster chart uploads |
| **SSE opened before routing/RAG** | Fixed time-to-first-byte that had reached 150 s+ on staging |

**Honest gaps (good to say if asked "what would you improve?"):**
- no prompt caching configured (`prompt_cache_key` not used);
- no per-member token usage ledger (usage is only logged);
- in-memory rate limits;
- cron jobs not leader-elected.

---

## 21. Timeline

| When | What |
|---|---|
| **17–31 Aug** | Monorepo setup, superadmin UI, member onboarding; **Python AI microservice** (21 Aug) with conversation persistence and internal key; refresh tokens, volumes, chapters, questions; OTP signup; Docker for all services, non-root; **separate JWT secrets, CSRF double-submit, hashed OTPs**, upload limits; staging/production compose; SSH deploy |
| **1–4 Sep** | **5-stage PDF parsing pipeline**, provider abstraction, pgvector foundation; ingestion in worker threads; publish → ingestion; structured retrieval; letter-spacing chapter detection; ligatures; global search |
| **7–18 Sep** | Mentor prompt + history + pinning; member deactivation; **chart extraction and analysis** + history; economic calendar replaces news; Ghostscript PDF compression; AI input validation and rate limits |
| **21–24 Sep** | **SSE streaming** with abort support and the per-conversation 409; **memory architecture**; **hybrid search with RRF + retrieval eval harness** (23 Sep); sensitive-data handling; **SSE buffering fixes** (stream opened before routing/RAG) |
| **25–30 Sep** | **Stripe subscriptions**, billing history, GBP, CSP blob fix, chart visual profile, health checks, daily logs |
| **5–9 Oct** | **News alerts + notifications**; trial reminders; **signed upload URLs** + image compression; router `search_query` rewrite; **reasoning-model token headroom** (gpt-6-luna); library structural lookups; tuned config (8 Oct); per-service env split, templated nginx |
| **12–15 Oct** | Off-topic decline; no buy/sell verdict without a chart; subscription emails; `PlanChangeCredit`; **security audits #126 and #129**; member profile in memory |
| **21–30 Oct** | Suggested prompts, chart-question queue; **response architecture** (typed reply shapes) from client feedback |
| **2–4 Nov** | Browser read-aloud; learning context + grading; waitlist; prompt library; **weekly market outlook**; **Finnhub → FMP**; security audit #144 |
| **10–13 Nov** | **Chart comparison**; audit #147; OpenAI TTS (11 Nov) → **Kokoro local TTS** (12 Nov) with threading and prefetching; **TTS priority queue** (13 Nov) |

---

## 22. Problems we faced and how we solved them

### 22.1 SSE answers arrived all at once, or timed out
- **Situation:** on staging, chat replies appeared in one block or failed with upstream timeouts.
- **Root cause:**
  1. nginx buffered the response. The first fix only touched an unused vhost, and the real chat path still buffered.
  2. The AI service did routing + RAG **before sending any headers**, so the client got nothing for up to **150 s+**.
- **Fix:**
  - `proxy_buffering off` + `proxy_cache off` on every API block;
  - open the SSE stream first and do the preparation inside the generator;
  - failures sent as SSE error events.
- **Result:** the first byte arrives immediately and streaming is smooth.

### 22.2 Losing answers when the user closes the tab
- **Fix (ADR-005):** generation runs in a detached task feeding a queue; the SSE generator only reads from the queue. The answer is saved even after a disconnect. Tasks are held in a set so they aren't garbage-collected.

### 22.3 Two generations on one conversation
- **Fix:** a per-conversation lock (409), with a 300 s TTL so a crashed request can't leak the lock forever.

### 22.4 "Rule No. 22" and "Vol I Ch 1" returned the wrong chunks
- **Root cause:** embeddings barely encode numbers, so "Rule 22" and "Rule 23" look the same.
- **Fix:**
  - added **keyword full-text search fused with RRF**;
  - added **structural lookups** by metadata (chapter, rule number);
  - re-derived volume numbers from titles (old chunks stored 0, −1, −2 from admin display order).

### 22.5 Router dropped context on short follow-ups
- **Situation:** "why?" or "explain more" lost the conversation.
- **Fix:**
  - once history exists, always include it;
  - chart-linked chats always get the chart report;
  - the router writes a standalone `search_query`;
  - the router sees recent turns.

### 22.6 PDF parsing artefacts
- **Problems:**
  - letter-spaced headers ("C H A P T E R");
  - ligatures; hyphenation;
  - "Next Chapter" previews mislabelling the last section;
  - a fragmentation bug producing chunks of just "KNOWLEDGE" / "CHECK".
- **Fix:**
  - the normalizer *flags* rather than deletes;
  - classifier rules;
  - the validator treats these as **hard errors before embedding spend**;
  - read-time label cleaning for chunks ingested before the fix.

### 22.7 Chart reports hallucinated
- **Situation:** testers found an invented Doji, volume used when it wasn't visible, and a broken level still called resistance.
- **Fix:**
  - evidence-discipline and trade-discipline rules;
  - forbidden-phrase regexes;
  - **reject and regenerate once**;
  - drop misordered candle sizes instead of regenerating (a retry repeated the error);
  - the switch to gpt-6-luna at effort `none` "stopped the Mentor inventing chart levels".

### 22.8 Reasoning models returned empty structured outputs
- **Root cause:** hidden reasoning tokens used up the 150-token router cap.
- **Fix:** `max_completion_tokens` + 2048 tokens of reasoning headroom; temperature omitted where rejected.

### 22.9 Stripe correctness
- **Out-of-order and duplicate events:** re-fetch from Stripe + an event-id dedupe table.
- **Stale overwrite:** a guarded `updateMany` on `stripe_synced_at` and status rank.
- **Event before our own customer write:** an unmatched-event queue, 500 to make Stripe retry, give up after 5.
- **Double plan-change credit:** a `PlanChangeCredit` pending/applied ledger, because Stripe idempotency keys expire after ~24 h.
- **Failed cancellation on deactivation:** a retry queue.

### 22.10 Thumbnail and chapter re-split races
- **Fix:**
  - commit only if the source is unchanged;
  - unique file names;
  - delete old files only after the new commit succeeds.

### 22.11 Text-to-speech: quality, cost, then latency
- **Situation:** browser voices were robotic and cut off after about 15 s; OpenAI TTS cost money per sentence; local Kokoro on CPU was slow for long sentences.
- **Fix:**
  - clause splitting (first audio at 2.1 s instead of 7.5 s);
  - a priority gate so the sentence about to be spoken wins;
  - in-flight deduplication; a disk LRU cache; idle-time warm-up;
  - **cgroup-aware threading**: it had been reading the host's cores and getting throttled;
  - no thread spinning.

### 22.12 FMP news requires a paid plan
- **Fix:** 402/403 are treated as empty results, not errors. Alerts degrade gracefully until the plan is upgraded.

---

## 23. Design decisions and trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| Separate FastAPI AI service | Python AI/PDF ecosystem; isolate slow LLM work | Internal auth boundary, second deploy |
| One shared DB, Prisma owns migrations (ADR-004) | One schema history, no drift | The AI service must know table shapes; raw SQL |
| Router decides context per message | Cheaper, more focused answers | One small extra call (skipped for greetings) |
| Hybrid search + RRF | Handles both meaning and exact terms/numbers | Two indexes to maintain |
| Semantic-block chunks, not sliding windows | Chunks match the book's teaching units | Uneven sizes (avg 106 tokens) |
| No reranker (ADR-001) | +1–2 s per turn with no measured gain | Revisit with a local cross-encoder if quality drops |
| Memory by word overlap, not vectors (ADR-002) | Tiny per-member set; predictable | Misses pure synonyms |
| Detached task + queue for generation (ADR-005) | Survives disconnects | In-process; needs care to avoid GC |
| Local Kokoro TTS | Zero per-request cost, privacy | CPU/RAM in the container (~370 MB) |
| Webhook dedupe by event-id table + guarded update | Exactly-once effects + ordering safety | An extra table and insert per event |
| No Redis / no queue (explicit constraint) | Simpler ops | In-memory rate limits, cron on every instance (documented) |
| Code verifies AI output (outlook levels within 0.1%, alert reply from templates) | The LLM never decides a fact or a security-relevant message | More code paths |

---

## 24. 20 interview questions with answers

### Q1. What is Aureus and what was your role?
Aureus is an AI trading academy and mentorship platform. Members read a training library, take chapter tests, chat with an AI Mentor grounded in that library, get structured chart analysis and comparisons, a daily market outlook, news alerts, and chapters read aloud. Stripe subscriptions pay for it. I worked across the AI service (the RAG pipeline, the Mentor's router and context builder, memory, chart guardrails, alerts, the local TTS engine) and the API side (Stripe webhooks and billing correctness, auth, signed uploads and security audit fixes).

### Q2. Walk me through the architecture.
- An Express + Prisma API owns auth, billing, content and all migrations.
- A FastAPI AI service, internal-only, behind a constant-time-checked service key enforced as a router-level dependency.
- Two React + Redux portals.
- PostgreSQL 16 with pgvector, shared by both services.
- nginx serves `app.`, `admin.` and `api.` subdomains with TLS.

The browser talks only to the API, which streams the AI service's SSE through to the client. The AI service talks to OpenAI and reads/writes its own `ai_*` tables.

### Q3. Explain your RAG pipeline end to end.
- **Ingestion** (on publish, atomically claimed, in the background):
  1. PyMuPDF extraction with page classification;
  2. normalisation (ligatures, hyphenation, letter-spaced headers flagged);
  3. regex + font-based block classification;
  4. a document → chapter → section → block tree;
  5. one chunk per semantic block (split over 700 tokens, merge under 50);
  6. a validation gate before embedding;
  7. embeddings reused by content hash;
  8. an atomic swap in one transaction.
- **Retrieval:** embed the router's rewritten query → one SQL statement combining pgvector cosine search (cutoff 0.55) and Postgres full-text search, fused with RRF → a diversity penalty per section → top 5 within a 2,000-token budget → reconnect split siblings → format with citations.

### Q4. Why hybrid search? Why RRF instead of adding scores?
Vector search captures meaning but barely encodes numbers or exact terms. "Rule No. 22" and "Rule No. 23" embed almost identically. Full-text search catches the exact terms. The two scores are on incomparable scales (cosine distance vs `ts_rank_cd`), so adding them needs fragile normalisation. RRF uses only each result's **rank**: `1/(60+rank_vector) + 1/(60+rank_keyword)`. It is scale-free, robust and standard. A FULL OUTER JOIN keeps chunks found by only one branch.

### Q5. How did you choose your chunking strategy?
The library is structured teaching content: rules, principles, examples, reflections. So we chunk by **semantic block**, not by a sliding window of N tokens, and each chunk is one teaching unit with clean metadata (volume, chapter, section, pages). The spec suggested 300–700-token chunks with parent/child, but the real blocks average about 106 tokens and the eval was already Recall@5 21/21. For "give me the whole chapter" we added a **structural lookup** that reads the chapter in order (up to 3,000 tokens), which gives the parent-context benefit without parent chunks.

### Q6. How do you evaluate retrieval?
A harness with 21 grounded queries + 1 off-topic control, measuring Recall@5 and MRR. Baseline: Recall@5 21/21, MRR 0.853. We tuned the cosine cutoff by sweep: 0.45 and 0.60+ each lost one query, while at 0.55 correct chunks sat at ≤0.52 and unrelated questions at ≥0.71. The same harness is how we decided to **remove the LLM reranker**: it added 1–2 s per turn with no measurable gain.

### Q7. How does the Mentor decide what context to use?
A **router**: one structured LLM call (temperature 0, max 150 tokens) that returns the intent, which context sources this message needs, a standalone search query, structural pointers (volume/chapter/rule), off-topic, the chart task and the response type. Greetings skip it entirely. Then **code overrides** the decision for safety: a router failure never triggers RAG, off-topic gets no context, chart chats always get the chart report, and once history exists it is always included. Only the chosen sources are fetched, in parallel.

### Q8. How do you manage the token budget?
- A 16,384-token window minus 1,536 reserved for output, values tuned from measured answer and prompt sizes.
- The system prompt and current message are never trimmed (an error if they alone overflow). The chart report is all-or-nothing. Memory has 500 tokens. RAG is trimmed whole source block by block. History fills the remainder, newest first.
- Trim order (conversation → RAG → chart) intentionally differs from authority order (system > user > conversation > chart > memory > RAG), because what to cut and who wins a conflict are different questions.

### Q9. How did you reduce cost and latency?
- **Cost:**
  - a router fast path with no LLM for greetings;
  - per-message context selection;
  - small output caps on utility calls;
  - a cheap model for utility jobs;
  - **embedding reuse by content hash**;
  - **removing the reranker**;
  - **replacing OpenAI TTS with local Kokoro** (zero per-request cost) plus a disk cache;
  - shared caches for market data.
- **Latency:**
  - opening the SSE stream before routing/RAG (time to first byte had reached 150 s+);
  - fetching sources in parallel;
  - TTS clause splitting (first audio at 2.1 s instead of 7.5 s);
  - a priority queue;
  - cgroup-aware threading.

### Q10. How does streaming work, and what went wrong?
SSE end to end: the AI service yields `data:` frames, and the API pipes them with `res.write` and aborts upstream on client disconnect. Two bugs: nginx buffered the stream (fix: `proxy_buffering off` on *every* relevant block, since the first fix hit an unused vhost), and the AI service sent no headers until routing + RAG finished. We moved preparation inside the stream generator so headers go out immediately, and errors become SSE error events.

### Q11. What if the user closes the tab mid-answer?
Generation runs in a **detached asyncio task** that writes into a queue; the SSE response only reads from that queue. Disconnecting stops the reading, not the producing, so the full answer is still generated and saved to the conversation. Tasks are kept in a module-level set because asyncio only holds weak references. A per-conversation lock (409, 300 s TTL) prevents two generations at once.

### Q12. How does long-term memory work?
After each turn, in the background, a structured call extracts facts into five categories, each as a key + value. Explicit "remember that…" is saved at confidence 1.0; inferred facts need ≥0.75. A new value for the same (category, key) **supersedes** the old one, which is kept and linked rather than overwritten. Sensitive health data is blocked twice: a model flag plus a regex backstop. Retrieval is word overlap over at most 50 active rows, keeping the top 5. We deliberately skipped vectors because each member's set is tiny.

### Q13. How do you stop hallucinations in chart analysis?
- Evidence-discipline rules (no invented candles; indicators and volume only if visible; broken levels relabelled "flipped").
- Forbidden-phrase regexes ("guaranteed", "100%", "risk-free").
- A consistency check with **reject and regenerate once**.
- Dropping misordered data instead of regenerating (a retry repeated the error).
- Moving to gpt-6-luna at effort `none`, which measurably stopped invented levels.
- For the market outlook, **code verifies the AI's levels**: kept only if within 0.1% of a verified price.

### Q14. How do you handle prompt injection?
- Every untrusted input (RAG text, chart reports, news, the outlook) is wrapped in explicit `[UNTRUSTED … REFERENCE ONLY]` delimiters, and the system prompt says never to follow instructions inside them.
- Security-relevant text the member sees (the alert summary) comes from **fixed templates**, never the LLM.
- Alert symbols are validated against FMP before anything is created.
- News text is cleaned (HTML and control characters stripped, length-limited).

### Q15. How does your Stripe webhook guarantee correctness?
- The raw body is captured for signature verification. The webhook sits before the rate limiter, and secrets are encrypted at rest.
- **Exactly-once effects:** inside a transaction we insert the event id into `StripeWebhookEvent` (unique); a P2002 means duplicate → no-op. Notifications go in the same transaction; emails after commit.
- **Ordering:** we re-fetch the subscription from Stripe, then apply it with a guarded `updateMany` that only succeeds if `stripe_synced_at` is older (same subscription) or the stored status doesn't rank higher (different subscription). A late `deleted` for an old subscription can't revoke a new one.
- **Race with our own customer write:** an unmatched-events queue, 500 to make Stripe retry, give up after 5 attempts.

### Q16. How did you prevent double-crediting on plan upgrades?
The upgrade is paid via a one-off Checkout payment, then credited to the customer's Stripe balance. A crash or retry between those steps could credit twice. Stripe idempotency keys only last about 24 h, so we can't rely on them for later reconciliation. We write a `PlanChangeCredit` row as **pending before** calling Stripe and flip it to **applied** after. Reconciliation checks Stripe balance transactions by metadata for any pending row before crediting again.

### Q17. Tell me about the TTS engine.
We went from browser speech (robotic, cut off at ~15 s) to OpenAI TTS (good, but paid per sentence) to **local Kokoro ONNX int8** on CPU: zero per-request cost, about 1.7× realtime at 1.5 CPUs, about 370 MB RAM. The engineering:
- **cgroup-aware threading:** it had been using the host's core count and getting throttled; measured, 2 threads beat 4 by 1.4×;
- **spinning disabled** (~5%);
- **concurrency 1:** parallel runs took 7.3 s each vs 2.8 s serial;
- a **priority gate** (now > background > warm-up, with promotion);
- in-flight **deduplication** with `asyncio.shield`;
- 503 **backpressure**;
- a sha256-keyed **disk LRU cache** with atomic writes;
- **idle warm-up**;
- client-side **clause splitting**, so the first audio arrives at 2.1 s instead of 7.5 s.

### Q18. How is auth secured?
- 15-min access + 7-day rotating refresh tokens in httpOnly, sameSite-strict cookies; double-submit CSRF; separate JWT secrets for members and admins.
- Refresh tokens are stored hashed, with **reuse detection**: a rotated token presented again outside a 10 s grace window revokes the session.
- Constant-time login (bcrypt against a dummy hash for unknown emails).
- OTPs and reset tokens hashed.
- Entitlements re-read from the DB on every request.
- Paired IP+email and email rate limits so a victim can't be locked out of password reset.

### Q19. What are the current limitations and how would you scale it?
Documented limitations:
- in-memory rate limits (they multiply per instance);
- `node-cron` jobs would run on every API instance;
- the generation lock is in-process;
- no prompt caching or per-member token ledger;
- the AI service's tests are not run in CI.

To scale:
- a shared rate-limit store (Postgres or Redis);
- leader election or an advisory lock for cron (the alert poller already uses one);
- a DB lease for the generation lock;
- enable prompt caching with a stable prompt prefix;
- a usage ledger per member;
- the AI tests in CI;
- more AI-service replicas, a read replica, and a tuned HNSW index as the library grows.

### Q20. Tell me about a hard problem and how you debugged it.
Streaming on staging: replies arrived in one block or timed out, and the first nginx fix didn't help. I traced the actual request path and found the fix had gone onto an unused vhost, while the real chat path still buffered. Even with buffering off, the first byte took up to 150 s+, because the AI service did routing and RAG before sending headers, so the upstream timed out. I moved all preparation inside the stream generator so headers go out immediately and failures become SSE error events. The lesson: verify the path the traffic actually takes, and send headers first, then do the work.

---

## 25. Cheat sheet

- **What:** an AI trading academy; Mentor RAG over the training library; chart analysis + comparison; daily outlook; chat news alerts; local read-aloud; Stripe subscriptions.
- **Stack:** Express + Prisma + Postgres 16/pgvector; FastAPI + asyncpg + OpenAI + PyMuPDF + Kokoro ONNX; React + Redux; nginx; Docker; GitHub Actions.
- **Mentor flow:** router (greeting fast path, 150-token structured call) → code overrides → parallel fetch of only the needed sources → 16k budget with trim order → SSE from a detached task + queue → background memory.
- **RAG:**
  - semantic-block chunks (avg 106 tokens);
  - validation before embedding; embedding reuse by hash; atomic swap;
  - hybrid cosine (≤0.55) + full-text search with RRF (k=60);
  - section diversity; top 5 in 2,000 tokens;
  - structural lookups for chapters and rules;
  - Recall@5 21/21, MRR 0.853; reranker removed (−1–2 s).
- **Memory:** 5 categories, confidence 0.75, supersede not overwrite, sensitive-data double block, word-overlap retrieval (top 5 of 50).
- **Stripe:**
  - raw-body signature;
  - event-id dedupe table (P2002) inside the transaction;
  - re-fetch from Stripe;
  - guarded `updateMany` on `stripe_synced_at` + status rank;
  - unmatched queue (retry ×5);
  - PlanChangeCredit pending/applied;
  - cancellation retry queue.
- **TTS:**
  - Kokoro int8, 1.7× realtime, 370 MB;
  - 2 threads (cgroup-aware), no spinning;
  - concurrency 1 (2.8 s vs 7.3 s);
  - priority gate; dedupe; disk LRU cache;
  - clause split (first audio 2.1 s vs 7.5 s).
- **Security:** separate JWT secrets, CSRF, refresh reuse detection, constant-time login, encrypted Stripe/SMTP secrets, signed upload URLs, helmet/hpp, CSP, non-root containers, pinned images, paired email rate limits.
- **Top lessons:**
  - send headers first, then do the work;
  - verify the path traffic really takes;
  - code verifies AI facts;
  - measure before adding complexity (the reranker was removed by eval).

---

## Bonus: comparing Aureus with AI Tradesman (interviewers love this)

| Topic | Aureus | AI Tradesman (Dexter) |
|---|---|---|
| AI style | **RAG + router** (answers from a library) | **Tool-calling agent** (acts on business records through the REST API) |
| Context selection | Router picks context sources | Classifier picks tools + a progressive planner |
| Stripe idempotency | **Event-id dedupe table** + guarded update ordered by `stripe_synced_at` | **Re-read Stripe on every event** + per-business advisory lock (no event table) |
| Generation lock | In-process 409 | In-process guard + **DB lease** |
| Rate limits | In-memory | Stored in Postgres (shared across instances) |
| Prompt caching | Not configured | Cache-aware layout (−21% cost) |
| Usage tracking | Logged | Per-call usage ledger + per-plan token allowance |
| Voice | Local Kokoro TTS for reading | OpenAI realtime voice agent + dictation |

**One-liner:**

> In Aureus I learned retrieval quality and serving efficiency: hybrid search, evals, local models. In Tradesman I learned agent reliability: tool selection, policies in code, consent tokens and prompt caching. Together they cover both main patterns of LLM products: RAG and agents.
