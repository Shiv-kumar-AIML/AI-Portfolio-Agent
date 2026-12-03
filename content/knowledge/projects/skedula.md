---
title: Skedula (AI Meeting Assistant): Architecture and Interview Guide
project: skedula
---

# Skedula (AI Meeting Assistant): Architecture and Interview Guide

Skedula is a personal project that Shiv is currently building. The code is public at
github.com/Shiv-kumar-AIML/Schedula. This guide separates what is **built** from what is
**planned**, because the project is still in progress.

## 1. Pitch

### 30 seconds

> Skedula is a team workspace with an AI assistant called Pimon. You ask Pimon "set up 30 minutes
> with two teammates tomorrow about the API design". Pimon finds the people, checks everyone's
> Google or Microsoft calendar, proposes the best slots and books the meeting only after you
> approve. Next, documents attached to a meeting are indexed with RAG, so Pimon can join the
> meeting and answer project questions live, with citations.

### 2 minutes

> It's three services: an Express + Prisma API that owns auth, workspaces and all business data;
> a FastAPI AI service that runs Pimon's agent loop; and a React web app. The browser only ever
> talks to the API. The AI service has no business data of its own: every tool Pimon calls goes
> back through the API's normal routes **as the person who asked**, so the API re-checks every
> permission and Pimon can never do more than that user can.
>
> Scheduling is deterministic code, not the model. The API merges everyone's busy time, walks the
> range in 15-minute steps inside every attendee's working hours (each in their own timezone),
> ranks the candidates and returns the top 3 with a reason each. Any action that changes data goes
> through an approval: Pimon proposes it, the user sees a confirmation card and presses Confirm,
> and the API re-validates and runs it exactly once.

## 2. Status

| Part | Status |
|---|---|
| Three services, auth, workspaces, teams, Pimon chat | Built |
| Dark UI with a 3D Pimon orb, landing page, app shell | Built |
| Google / Microsoft sign-in, invites, company email-domain lock | Built (real OAuth still to verify with test users) |
| Team chat: channels, DMs, groups, files, realtime (Socket.IO) | Built |
| Calendar connection, availability, slot finding | Built |
| Approval flow (Pimon proposes, the user confirms) | Built |
| Booking with email invites on Google / Outlook | In progress |
| Meeting documents + RAG, video room, Pimon in the meeting | Planned (being built next) |

## 3. Tech stack

| Area | Choice |
|---|---|
| Web | React 19, Vite, TypeScript, Tailwind 4, shadcn/ui, motion, three.js (React Three Fiber), Socket.IO client |
| API | Node 20, Express 5, TypeScript, Prisma, zod, Socket.IO |
| AI service | Python 3.13, FastAPI, asyncpg, httpx, OpenAI SDK (OpenAI or NVIDIA NIM Nemotron) |
| Database | PostgreSQL, with pgvector for document search |
| Video (planned) | LiveKit |
| Ops | Docker Compose (local, staging, production), Nginx, GitHub Actions |

## 4. Architecture

```
Browser ──cookie JWT + CSRF──▶ api ──X-Internal-Service-Key + X-User-Id + X-Organization-Id──▶ ai-service
                               ▲                                                                 │
                               └──────── same key + same acting user (BusinessClient) ───────────┘
                                         (every Pimon tool call goes back through the API)
```

- **web → api:** HTTPS with a cookie JWT and CSRF double-submit; Socket.IO for realtime.
- **api → ai-service:** internal routes protected by a service key; the acting user and workspace
  always come from the session, never from the request body.
- **ai-service → api:** a `BusinessClient` calls the normal `/api/app/*` routes as the same user.
- **ai-service** only reads and writes its own conversation tables. The API's Prisma migrations
  own the whole schema.
- **Calendars:** one `CalendarProvider` interface with a Google and a Microsoft adapter, so the
  scheduling code never knows which provider it is talking to. Only free/busy is read, never
  event details. Expired tokens are refreshed; a refused refresh marks the account "reconnect".

## 5. Pimon: the agent

One turn:
1. The API forwards the message with the acting user and workspace.
2. Pimon loads who the user is and builds the system prompt (name, role, workspace, timezone,
   current local time).
3. A **tool planner** sends only the tool categories this message needs.
4. **Forced lookup:** if the message is about people, teams or scheduling, the first round uses
   `tool_choice: required`. Without it, the model once answered "who leads it?" from memory and
   invented a name.
5. **Agent loop:** arguments are validated against each tool's Pydantic model (`extra="forbid"`),
   the action level is checked, read tools run in parallel and write tools one at a time.
6. The answer streams to the browser as SSE, with a live step per tool ("Checking calendars…").

### Action levels

| Level | Runs | Examples |
|---|---|---|
| READ | Freely, in parallel | find people, check availability, my agenda |
| DRAFT | Freely, changes nothing | draft title and agenda |
| CHANGE | Only after the user approves | add to calendar, create meeting |
| SENSITIVE | Approval with stronger wording | cancel a meeting with attendees |

### Tools built so far

`list_teams`, `get_team_members`, `search_members`, `find_people` (resolves names; asks which one
when two people match), `check_availability`, `find_meeting_slots`, `my_agenda`,
`add_to_calendar` (approval), `list_my_meetings`, `get_meeting`.

## 6. Approval flow (how changes need approval)

1. Pimon calls a CHANGE tool. The loop never runs it directly: it builds the exact operation and
   sends it to `POST /approvals`.
2. The API validates it with the same rules as the real route, stores an **ApprovalRequest** with
   a hash, and writes a plain-words summary in code.
3. A **confirmation card** appears in the chat. The model is told nothing is saved yet.
4. The user presses Confirm from their own session (the internal key gets 403). The API checks the
   hash and the 15-minute expiry, re-validates, and runs it once: PENDING → EXECUTING in one
   conditional update, so a double click returns the same result.
5. Cancel, expiry or a failed check means nothing happens, and the card says so.

## 7. Scheduling logic (in code, not in the prompt)

1. Resolve "tomorrow" or "next week" in the organiser's timezone.
2. Union the busy intervals of all required attendees.
3. Step through the range in 15-minute increments: the slot must fit inside every attendee's
   working hours, overlap nothing busy, and not be in the past.
4. Rank: fewer back-to-back meetings, closer to mid-morning or mid-afternoon, then earlier.
5. Return the top 3 with a one-line reason each. People without a connected calendar never block a
   slot; Pimon says it couldn't check them.
6. Right before booking, availability is checked again.

The model once worked out an overlap by itself from working hours, and got it wrong. So
`find_meeting_slots` requires at least one colleague id from `find_people`, and the prompt says only
that tool may work out meeting times.

## 8. Meeting documents and RAG (being built)

- Documents (PDF, DOCX, PPTX, TXT, MD) are attached to a meeting as **Team only** or **All
  attendees**.
- Indexing: extract text with page numbers, split into ~800-token chunks with ~100-token overlap,
  embed, and store the chunks in PostgreSQL with pgvector.
- Answering: hybrid search (pgvector cosine + PostgreSQL full-text, merged) over **only the
  documents this person may see**, top 6 chunks, and every fact cited as file and page.
- Visibility is enforced in the search query itself, so a guest can never retrieve a team-only
  document. Document text is treated as data, never as instructions.
- If nothing relevant is found, Pimon says the documents don't say, instead of guessing.

## 9. Interview questions

**Why does Pimon call the API instead of the database?** So there is one place that enforces
permissions. Pimon acts as the user, and the API runs the same checks it runs for the web app.

**Why is scheduling code instead of the LLM?** Time arithmetic across timezones has to be exact and
testable. The model chooses what to do; code works out the times.

**How do you stop the agent from making changes on its own?** CHANGE tools only create an approval
request. The user confirms from their own session, and the API re-validates and executes it once.

**How do you stop it inventing people?** Forced lookup on people and scheduling questions, exact
name matching, and asking when a name matches more than one person.
