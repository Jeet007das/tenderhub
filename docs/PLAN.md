# TenderHub: build plan

TenderHub is a tender management platform for India: state-wise tenders across every domain. It
has search, dashboards, bidding, evaluation, admin-controlled role-based access, an AI assistant with
RAG and an MCP server. It is also meant to serve as the base for later AI proofs of concept.

## Decisions

| Area | Choice | Why |
|---|---|---|
| Frontend | React 19 + TypeScript 7, Vite 8, Tailwind v4, shadcn/ui (Radix, "Nova" preset) | Requested; accessible primitives; easy to theme |
| Server state | TanStack Query 5; React Router 8; react-hook-form + Zod 4 | Caching, typed forms, URL state |
| Backend | Python 3.14, FastAPI, SQLAlchemy 2 (async), Alembic, Pydantic 2 | Requested; typed, fast |
| Architecture | 7 services behind one gateway; one Postgres with a schema per service; Redis Streams event bus | Real microservice boundaries without Kubernetes overhead |
| Auth | RS256 JWT access tokens (15 min) plus rotating httpOnly refresh cookies; Argon2id | Services verify with the public key only; reuse detection on refresh |
| Authorisation | Permissions → roles → users; feature flags; server-driven menus | Admins control what every role can see and do, live |
| AI | LangGraph agent; Bedrock (Claude Sonnet 4.5, Mistral) or Ollama (qwen3:14b); ChromaDB RAG | Requested; local models while the AWS keys are invalid |
| Tools | MCP server (Streamable HTTP) with built-in tools and admin-defined tools | The in-app chatbot and external agents (Claude Desktop/Code) share one tool layer |
| Files | S3 (SSE, presigned URLs) or local disk with signed URLs | Requested S3; local fallback for development |
| Email | Gmail SMTP (app password) or console mail log | Real invites, resets and alerts |

## Phases

1. **Foundation.** Workspace, shared library, contract, design system.
   - Shared library: settings, errors, logging with request ids, JWT, feature gate, event bus, audit, app factory.
   - Catalog of permissions, roles, features and menus.
   - India reference data (36 states/UTs, 208 districts, 22 domains) and demo data.
   - The API contract (docs/API_CONTRACT.md).
   - Frontend theme, shell, auth flows and shared form controls.
2. **Identity and access.** Register, verify, login, refresh, reset, invitations, the super admin bootstrap, roles and permissions, escalation rules, menus, features, organisations, sessions, API tokens. Then the gateway: routing, rate limits, CORS and the JWT pre-check.
3. **Tenders.**
   - The CPPP-style tender model and the full-text plus trigram faceted search.
   - The GFR publish checks, corrigenda with diffs, clarifications, watchlist, saved searches, calendar, metrics and market intelligence.
   - The seed generator: about 1,800 fictional tenders.
4. **Bidding and evaluation.**
   - The bid lifecycle: technical compliance, BOQ pricing, EMD/exemptions, declarations.
   - Sealed bids until the deadline; technical, then financial opening.
   - L1/QCBS ranking with the MSE L1+15% flag, then award.
5. **Documents and notifications.** Uploads with type sniffing and size limits, S3/local storage and signed URLs. In-app notifications, branded emails, deadline reminders and the audit log store.
6. **AI and MCP.**
   - Chroma indexes: tenders, documents, knowledge.
   - The LangGraph agent with streaming and citations, plus tender summaries, bid-fit scores, smart search, AI settings and usage.
   - The MCP server: built-in tools, the Tool Builder and personal-access-token auth.
7. **Frontend pages.**
   - Dashboard, explore, tender detail, statewise tile map, calendar, analytics, market.
   - The tender wizard (9 steps), bid form, evaluation workspace, assistant, knowledge base, developer page and profile.
   - The admin console: users, administrators, roles matrix, menu manager, features, organisations, MCP tools, AI settings, audit, system health.
8. **Integration and testing.** Unit tests per service, frontend component tests, Playwright end-to-end flows, the one-command `./dev.sh`, and the docs.

## Features added beyond the brief

These come from the market research in docs/MARKET_RESEARCH.md:
- GFR 2017 checks when publishing:
  - the minimum bid period (21/28 days);
  - EMD within 2–5% (a warning);
  - QCBS weights summing to 100, with quality at most 80.
- A separation-of-duties switch: the creator cannot publish their own tender (an admin-controlled feature).
- MSE purchase preference (L1+15%) and Make in India class fields.
- Corrigendum history with old/new diffs; a sealed-bid model; an award record.
- Saved-search alerts, deadline reminders, the watchlist and the deadline calendar.
- India tile map: state-wise heat without drawing contested borders.
- ⌘K command palette; dark mode; server-driven menus that update live when an admin edits them.
- AI tender summary with an eligibility matrix, a bid/no-bid fit score, and semantic "smart search".
- Personal API tokens plus MCP, so Claude Desktop or Claude Code can search tenders as the signed-in user, under the same RBAC.
- Audit log of every admin action, login, token and tender/bid change.

## Not in this version

- Digital signatures (Class III DSC) and encrypted bid covers: simulated, not implemented.
- Payments (EMD/fee gateways), reverse-auction bidding rounds, Hindi/regional languages.
- Docker/Kubernetes deployment files (no Docker on this machine); runs natively with `./dev.sh`.

## Status (22 Dec 2026)

All 8 phases are built and running locally (`./dev.sh`).

| Area | Verified by |
|---|---|
| Shared library + 7 services | Per-service pytest; 151 tests: common 6, identity 21, gateway 13, tender 22, document 15, notification 18, ai 36, mcp 20. ruff and mypy are clean |
| Live stack through the gateway | `backend/scripts/smoke.py` exercises login/refresh, RBAC isolation, feature toggles, search (incl. typos), metrics and the full tender → clarification → bid → withdraw → cancel flow. It also covers documents (signed URLs, spoofed-type rejection), AI chat with RAG and MCP tools, and the MCP server |
| Frontend | Vitest component tests, `tsc -b`, oxlint and `vite build`. Playwright end-to-end tests (`frontend/e2e`): auth, a crawl of every menu page for all six roles, explore/search/detail, the statewise drill-down, and an admin feature toggle that changes another user's menu |
| AI provider | Bedrock is the default; it falls back to Ollama per request and stays on Ollama for 5 min after a Bedrock auth error. The embedding provider is probed at startup. While the AWS key is invalid, Ollama serves |
