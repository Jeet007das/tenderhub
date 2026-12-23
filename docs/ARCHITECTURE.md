# TenderHub architecture

## System overview

```mermaid
flowchart LR
  B[Browser<br/>React SPA :5173] -->|/api, /mcp| G[Gateway :9000<br/>routing · CORS · rate limit · JWT pre-check]
  X[Claude Desktop / Claude Code<br/>MCP client] -->|/mcp + PAT| G
  G --> I[identity :9001]
  G --> T[tender :9002]
  G --> D[document :9003]
  G --> A[ai :9004]
  G --> N[notification :9005]
  G --> M[mcp :9006]
  A -->|MCP client, user's JWT| M
  M -->|internal + user JWT| T & I & A
  D -->|internal| T
  I & T & D -->|events| R[(Redis Streams<br/>tenderhub:events)]
  R --> N & A
  I & T & D & A & N & M --> P[(PostgreSQL tenderhub<br/>one schema per service)]
  D --> S3[(S3 or local disk)]
  A --> C[(ChromaDB)]
  A --> L[OpenAI, Bedrock or Ollama]
  N --> SMTP[Gmail SMTP]
```

- **One database, a schema per service.** Each service owns its schema, runs its own Alembic migrations, and never reads another
  service's tables. Cross-service data goes over HTTP `/internal/*` routes (which need `X-Internal-Token` and are never
  exposed by the gateway) or over events.
- **The event bus** is a Redis Stream `tenderhub:events` with consumer groups `notification` and `ai`. A failed handler moves
  the message to `tenderhub:events:dlq`, so it is never retried forever.
- **The shared library** `backend/libs/common/tenderhub_common` provides settings, the error envelope, request-id logging, JWT
  verification, the feature gate, the event bus, the audit helper, pagination, the inter-service HTTP client and the app factory.
  It also holds the **catalog** of permissions, roles, features and menus, and the India reference data.

## Request flow

```mermaid
sequenceDiagram
  participant U as Browser
  participant G as Gateway
  participant S as Service
  U->>G: GET /api/tenders/search?q=road (Bearer JWT)
  G->>G: rate limit (Redis) · block /internal · verify JWT signature
  G->>S: GET /tenders/search (X-Request-ID)
  S->>S: verify JWT (public key) · require_permissions · require_feature
  S-->>G: 200 {items,total,page,page_size}
  G-->>U: 200
```

## Identity, RBAC and admin control

```mermaid
flowchart LR
  P[35 permissions] --> R[Roles<br/>super_admin · admin · procurement_officer · evaluator · auditor · bidder · viewer · custom]
  R --> U[Users]
  F[18 feature flags<br/>on/off + role limit] --> MN[Menus<br/>permission + feature]
  R --> MN
  MN --> NAV["GET /api/me/navigation<br/>server-driven sidebar"]
```

**Tokens:**
- Identity signs RS256 access tokens (15 min). Their claims hold the user, org, roles and **effective permissions**.
- Every other service verifies them with the public key alone, with no call to identity per request.
- Refresh tokens are opaque, rotating and httpOnly (`th_refresh`, Path `/api/auth`). Reusing an old one revokes the whole family.

**Escalation rules:**
- Only `super_admin` holds `admin.admins.manage`, so only a super admin can create or remove administrators.
- Nobody can grant a permission they don't hold.
- The last super admin cannot be removed.

**Feature flags:**
- Stored in identity and mirrored to the Redis hash `tenderhub:features`. Each service checks them with `require_feature(key)`, caching for 3 s.
- A disabled feature hides its menus and its routes answer `403 feature_disabled`.
- A flag can also be limited to some roles. Super admins bypass role limits, but a globally disabled feature stays off for them too.

**Menus:**
- Stored in identity, editable by admins: label, icon, order, group, required permission, visibility.
- The navigation endpoint filters them by the caller's permissions and features.
- The admin menus are lockout-protected, so admins cannot hide them from themselves.

**Super admin bootstrap:** signing up with `SUPER_ADMIN_EMAIL` creates a super admin on the platform organisation. There is also a CLI.

## Tenders, bidding and evaluation

The tender model follows India's CPPP/GeM conventions:
- reference number;
- buyer organisation;
- state/district;
- domain/category;
- tender type (open/limited/single/global/EOI);
- form of contract;
- evaluation method (L1, QCBS, QCBS with weights);
- estimated value, EMD, document fee, MSE/startup exemptions, Make in India class;
- the key dates (publish, clarification end, bid submission end, technical and financial opening);
- eligibility criteria, technical specifications, BOQ line items, documents and contacts.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> published: publish (GFR checks)
  published --> published: corrigendum (diffs kept)
  published --> closed: bid deadline passes / close
  closed --> technical_evaluation: open technical bids
  technical_evaluation --> financial_evaluation: open financial bids (qualified only)
  financial_evaluation --> awarded: award (AOC)
  published --> cancelled
  closed --> cancelled
```

**Publish checks (GFR 2017):**
- At least 21 days to submit (28 for global tenders).
- QCBS weights must sum to 100, with quality at most 80.
- EMD outside 2–5% of the estimated value raises a warning.
- Required fields and dates must be in order.
- With *separation of duties* turned on, the creator cannot publish their own tender.

**Bids:**
- Prices are sealed: buyers cannot see a price before financial opening.
- Vendors fill in technical compliance per criterion and BOQ pricing, upload documents, and claim an EMD exemption if they are an MSE or startup.
- They submit before the deadline, and can withdraw before it.

**Evaluation:**
- Technical scoring comes first; qualified bids then go to financial opening.
- Ranking is by L1, or by the QCBS combined score.
- An MSE bid within L1+15% is flagged for purchase preference.
- The award then notifies the winner.

**Search:**
- Postgres full-text search (`tsvector`, weighted title > reference > description) plus `pg_trgm` for typo tolerance.
- Facets: state, domain, status, type, value band and closing window.
- Sorts: relevance, closing soon, newest, value.
- AI *smart search* adds semantic matches from Chroma.

**Real tenders: CSV import** (`tender_service/importer.py` parses, `routers/imports.py` writes):

```mermaid
flowchart LR
  CSV[CSV file<br/>CPPP export or template] --> Parse[Map columns<br/>normalise ₹, dates, states]
  Parse --> Preview[Dry run:<br/>create / update / error per row]
  Preview -->|Import| Write[(tender.tenders<br/>+ import_batches)]
  Write --> Events[tender.published / updated<br/>corrigendum_issued]
  Events --> Alerts[Saved-search alerts,<br/>watchers, AI index]
```

- **Two modes:**
  - *Listing* (admins): tenders from other portals, stored with `buyer_org_id = NULL`, `source = 'import'` and the portal link. Bids and clarifications on them answer 409 `external_tender`; the page links to the source portal instead.
  - *Draft* (buyers): rows become the officer's own drafts, completed and published through the wizard.
- **Every upload is previewed first** (`dry_run`, the default): nothing is written until the user confirms. Rows with errors are skipped, and the rest are written in one transaction.
- **Re-imports:** a reference number that matches an earlier import updates that tender. For a listing, a change to its dates or amounts becomes a corrigendum, so watchers are alerted as they are for a buyer's own change.
- **Limits:** 5 MB and 2,000 rows per file; one `import_batches` row and one audit entry per import.

## AI assistant and RAG

```mermaid
flowchart TB
  Q[User question] --> AG[LangGraph agent]
  AG -->|retrieve| CH[(Chroma: tenders · documents · knowledge)]
  AG -->|tool calls, user's JWT| MCP[MCP server]
  MCP --> TS[tender service]
  AG --> LLM[OpenAI GPT-6 Luna / Sol / Astra<br/>or Bedrock, fallback Ollama qwen3:14b]
  AG -->|SSE: token · tool · citation · done| UI[Chat UI]
```

**Indexing:**
- The `ai` service consumes `tender.*` and `document.*` events.
- It chunks text (PDF, DOCX and XLSX are parsed), embeds it with OpenAI text-embedding-3-small (or Titan v2 / nomic-embed-text), and upserts it into Chroma with metadata.
- An admin can trigger a full reindex.

**Chat:**
- The agent retrieves context and can call MCP tools as the signed-in user, so it can never see more than the user could.
- It streams tokens and tool events over SSE and returns citations. Sessions and messages are stored in the `ai` schema.

**Insights:**
- A tender summary with an eligibility matrix and risks.
- A bid/no-bid fit score for the user's organisation.
- A "similar tenders" list.

**Settings:** admins choose the provider and models, temperature and top-k, and watch usage (tokens and latency per day).

## MCP server and Tool Builder

- **Transport:** Streamable HTTP at `/mcp`, stateless, with JSON responses.
- **Authentication:** a JWT, or a personal access token (`th_pat_…`) that identity exchanges for the user's principal.
- **Built-in tools** wrap tender, metrics, calendar, bids and knowledge APIs. Each one checks the caller's permissions.
- **Tool Builder:** admins define new tools as data:
  - name, description and JSON input schema;
  - a target, one of: an allow-listed internal API call with templated path and query, a fixed knowledge-base query, or a templated prompt;
  - the permission it requires.
  
  Admins can test a tool in the UI before enabling it. Tools appear in `tools/list` straight away, for the in-app agent and for external clients.

## Documents

- Uploads are type-sniffed (magic bytes, not just the extension), size-limited, and stored under `S3_PREFIX` with
  server-side encryption, or on local disk.
- Downloads use short-lived presigned S3 URLs, or HMAC-signed local URLs.
- Access is checked against the linked entity: tender documents are public once the tender is published;
  bid documents are visible to the vendor, and to the buyer only after opening; profile pictures are visible to signed-in users.

## Notifications and audit

- In-app notifications and branded HTML emails go out for invitations, verification, password reset, published tenders
  matching a saved search, corrigenda on watched tenders, clarification answers, bid receipts and awards.
- A scheduler sends deadline reminders (7/3/1 days) for watched tenders.
- Every admin action, login, token change and tender/bid change is recorded as `audit.recorded` and stored by the
  notification service. Admins and auditors can filter and export it.

## Frontend

- **Shell and routing:**
  - Vite + React 19 + TypeScript; shadcn/ui (Radix) and Tailwind v4 with a custom indigo/saffron theme and dark mode.
  - The server-driven sidebar is grouped and shows badges.
  - ⌘K command palette, breadcrumbs, a notifications bell and a quick assistant drawer.
  - Lazy-loaded routes behind permission and feature guards.
- **Data and forms:**
  - TanStack Query handles server state; tokens are held in memory only, with a single-flight silent refresh.
  - react-hook-form + Zod handle forms. The tender wizard has 9 steps with a field array for BOQ, criteria and documents, and inline GFR checks.
- **Charts:** Recharts through the shadcn chart wrapper. The state map is an India tile grid, which avoids drawing contested borders.

## Local development choices

| Concern | Production | Development default |
|---|---|---|
| Files | S3 (`STORAGE_BACKEND=s3`) | Local disk + signed URLs |
| LLM | OpenAI (Bedrock optional) | OpenAI, falling back to Ollama `qwen3:14b` |
| Embeddings | OpenAI `text-embedding-3-small` | The same, falling back to `nomic-embed-text` |
| Email | Gmail SMTP | Gmail SMTP (`EMAIL_MODE=console` to log only) |
| Process manager | systemd / containers | honcho (`./dev.sh`) |
