# Project rules

Four services plus shared content: `frontend/` (React + Vite + shadcn/ui), `api/` (Express + TS
gateway), `ai-service/` (FastAPI agent + RAG), `browser/` (Playwright Chromium for the mini-OS
browser), and `content/` (the owner's data). See README.md for the architecture.

## Content
- `content/profile.json` and `content/knowledge/**/*.md` are the single source of truth for facts
  about the owner. Both the api and the ai-service read them. Never hardcode facts about the owner in
  code or prompts.
- Tests never read the real `content/`: api and ai-service tests use their own copy in
  `tests/fixtures/content/`, so editing the profile can't break them.
- A project deep-dive is `content/knowledge/projects/<slug>.md` with `project: <slug>` in its
  frontmatter, and the slug must match `profile.json`.

## ai-service
- **Tools**: one class per tool in `app/tools/`, extending `BaseTool` with a Pydantic `args_schema`,
  registered in `TOOL_CLASSES` (`app/tools/__init__.py`). Tools return `ToolResult`: `data` goes
  to the model, `ui` becomes a card, `sources` become citations. Errors are returned as data and
  never raised.
- **Write tools** set `is_write = True`. The agent runs them alone and in order, and at most one per
  turn. A write tool may only use values the visitor typed: say so in its description AND check it
  in code against `ToolContext.user_texts` (see `send_message`); the prompt alone is not a defence.
- CPU-heavy work in a tool (retrieval, embedding, reranking) runs in `asyncio.to_thread`, never on
  the event loop. Tool errors given to the model are generic; details go to the log.
- **New cards** need a `ui_card` on the tool, a component in `frontend/src/components/cards/`, a
  `case` in `cards/index.tsx`, and the `CardType` union in `frontend/src/types.ts`.
- **Stream frames** are documented in `ai-service/docs/STREAM_CONTRACT.md`. Change it together with
  `agent_service.py`, `frontend/src/types.ts` and `frontend/src/lib/chatState.ts`.
- **Errors**: log a real failure with `logger.exception` / `logger.error`; `app/core/alerts.py`
  forwards every ERROR record to the api (`POST /internal/alerts`), which emails the owner. Use
  `warning` for anything expected or recovered (a fallback model, a retry), so it doesn't alert.
- **The prompt** (`app/prompts/system.py`) takes the owner's name from the profile and must use no
  hardcoded names.
- **Retrieval** is BM25 + dense → RRF → cross-encoder rerank, all in `HybridRetriever.trace()`
  (`app/rag/retriever.py`); `search()` (the chat's tool) and the landing page's RAG explorer
  (`/internal/rag/explain` ← public `/api/rag/explain`) both run it, so the explorer always shows
  what the chat really does. Change retrieval only there. Every stage degrades instead of failing.
  The embedding and reranker models are baked into `ai-service/Dockerfile`: change a model name in
  `config.py` and the Dockerfile together.
- ai-service is internal-only: no nginx route and no published port in production.
- Checks: `uv run ruff check app tests`, `uv run ruff format --check app tests`, `uv run mypy app`
  (strict), `uv run pytest`. Tests never call Groq; use `FakeLLM` from `tests/conftest.py`.

## api
- Every public route is validated with zod (`src/utils/validation.ts`), rate-limited
  (`src/middleware/rateLimiters.ts`), and documented with an `@openapi` JSDoc block.
- `X-Internal-Service-Key` and the admin token are compared only with `safeEqual` /
  `isValidInternalServiceKey` (`src/utils/internalServiceKey.ts`). Never use `===`.
- **Database**: after any change to `prisma/schema.prisma`, create a migration with
  `npx prisma migrate dev --name <name>`. Never use `prisma db push`. Every table has `createdAt` and
  `updatedAt`.
- Anything that costs money or quota is capped: chat (per IP, and 12,000 characters per request),
  agent-sent messages (per session and per day, `POST /internal/messages`), and email (one daily
  budget in `src/lib/email.ts`, part of it reserved for error alerts).
- Admin and stats queries use Prisma aggregates (`count`, `groupBy`, `aggregate`). Never load rows into
  Node just to count them.
- Background work (notifications, chat logs) catches its own errors and never fails the request.
- **Error alerts**: an error the owner must fix is reported with `reportError()`
  (`src/services/AlertService.ts`), which emails what, where, when and why (grouped, rate-limited,
  secrets redacted). The 500 handler, process-level errors, chat/RAG upstream failures and failed
  background writes already call it. Expected outcomes (4xx, rate limits, the ai-service warming up)
  are not errors and must not be reported.
- Tests live in `api/tests/*.test.ts` with Prisma and `fetch` mocked (`tests/helpers.ts`).

## frontend
- UI components come from shadcn/ui (`src/components/ui/`, Base UI flavour: use `render` props,
  not `asChild`). Icons come from lucide-react. Brand logos are in `src/components/BrandIcons.tsx`.
- Every text size scales across breakpoints (base / `sm` / `md` / `lg`). The page must work at
  phone width.
- Model text is rendered only through `<Markdown>` (no raw HTML). External links open with
  `rel="noopener noreferrer"`.
- Links that leave the site use `<ExternalLink>` (`src/components/ExternalLink.tsx`): inside the
  mini-OS it opens them in the OS browser. Web pages there run in the live browser
  (`src/lib/remoteBrowser.ts`); the previews used when it's unavailable are picked in
  `src/lib/browserUrl.ts`.
- Forms validate before submit, and a field's error clears as soon as the user types in it (see
  `ContactDialog.tsx`).
- Browser storage access always goes through `src/lib/storage.ts` (guarded).
- The landing sections below the fold live in `src/components/landing/` and take everything from
  `profile.json`: a project's `caseStudy` (screens, features), `photos`, `agentDemo`, and `metrics` on
  projects and jobs. A section with no data renders nothing. Their images go in `public/images/`,
  as WebP and with names, emails and other people's data blurred out.

## browser
- Internal-only, like ai-service: no nginx route, no published port in production. Visitors reach it
  through the api's WebSocket relay at `/api/browser` (`src/services/BrowserProxy.ts`: origin check,
  per-IP limits), which adds `X-Internal-Service-Key`.
- The protocol is `browser/src/protocol.ts` (zod-validated). Change it together with
  `frontend/src/lib/remoteBrowser.ts`.
- Top-level pages are limited to the allowlist (`browser/src/allowlist.ts`), and no request may reach a
  private host. Never loosen either to "any URL": the browser runs on our server. Every request and
  WebSocket is checked, by name and by what the name resolves to (`resolvesToPrivate`); the main
  frame is re-checked after redirects. In production the browser is on its own Docker network,
  shared only with the api.
- LinkedIn never opens in the live browser (`NEVER` in `allowlist.ts`, `NEVER_LIVE` in
  `frontend/src/lib/browserUrl.ts`): the owner's profile is the OS's own LinkedIn page, other LinkedIn
  pages open only in a real tab. Never sign the live browser in to any account.
- Live pages are restyled to the mini-OS theme in `browser/src/theme.ts`: GitHub through its Primer
  variables, every other site by mapping each element's own colours onto the palette. The script runs
  inside every page — keep it valid plain JS (a test checks it parses).
  The frontend sends the theme tokens from `index.css` (`readTheme`); only hex colours are accepted.
- Keep the Docker image tag (`browser/Dockerfile`) equal to the `playwright` version in `package.json`.
- It is optional in production: only with `LIVE_BROWSER=on` in `deploy/aws.env` (release tags end
  in `-live`). Otherwise the frontend is built with `VITE_LIVE_BROWSER=off` (`LIVE_BROWSER` in
  `src/lib/browserUrl.ts`) and never tries the live browser; the mini-OS must work fully on its
  previews.
- Checks: `npx tsc --noEmit`, `npm test`.

## Deploy
- Production is one EC2 server (steps in `DEPLOY.md`). Nothing is built on it: `deploy/release.sh`
  runs every test suite (`deploy/run-tests.sh`), builds the images from the commit (git archive),
  pushes them to ECR (`portfolio/*`, tagged with the commit) and has the server pull them. Roll back
  with `deploy/release.sh deploy <tag>`.
- The server's `content/`, compose file and nginx config are copied by `release.sh` from the same
  commit. Never edit them on the server.
- Cloudflare proxies the site; the compose nginx terminates TLS with a Cloudflare Origin Certificate
  and restores the visitor's IP from `CF-Connecting-IP` for Cloudflare's ranges only
  (`nginx/production.conf`). The api trusts exactly one hop (that nginx): never add another proxy.

## Process
- Follow the existing patterns in each service before adding new ones.
- When a new rule comes up, add it to this file.
