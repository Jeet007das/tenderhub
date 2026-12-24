# TenderHub v2: the UI agent (plan and architecture)

Status: **built** · revision 4 · 24 December 2026. **Playwright MCP now drives your own Chrome tab, and
Administrators have the agent** (section 0.1). Section 0 lists what was built and where it differs from the plan.
The API is specified in [UI_AGENT_CONTRACT.md](UI_AGENT_CONTRACT.md); browser setup is in
[UI_AGENT_PLAYWRIGHT.md](UI_AGENT_PLAYWRIGHT.md).

You chat in the same TenderHub chatbot, and **the page moves with the conversation**. For example:
- *"Show me road tenders in Pune closing this week"*: the page under the chat switches to the tender search with
  those filters, and the chat answers.
- *"Create a draft tender: road resurfacing in Pune, ₹2.4 crore, EMD 2%, bids close 15 January"*: the agent then:
  1. opens New tender;
  2. fills each step while you watch;
  3. saves the draft;
  4. asks you before anything is published.

The chat shows clearly what the agent is thinking and what it is about to do. Every user session, run and step is
tracked. Bots can't start or steer it, and the agent never talks to other bots.

What's new in this revision, from your feedback:

| You asked for | Where |
|---|---|
| The UI moves automatically from the chat, with no switch | Sections 3 and 6 |
| Every user session tracked properly | Section 9 |
| The chat shows the agent's thinking and its log | Section 8 |
| Guardrails: no bot attacks, no bot-to-bot communication | Section 10 |
| Better solutions and tools | Sections 3, 5 and 16 |
| Built inside `backend/services/ai` | Section 4 |
| Any LLM later (Azure OpenAI, AWS Bedrock, …) | Section 7 |

Items marked **(spike)** are things the docs describe only briefly, or that I couldn't confirm. Phase 0 proves them
before anything depends on them.

---

## 0. What was built

### 0.1 Revision 4: Playwright MCP in your own Chrome tab, for Administrators

Revision 3 left two gaps, which you hit in testing:
- **"open mytender" didn't reach the agent.** Your account (`admin@demo.example`, *Administrator*) didn't have the
  agent: revision 3 gave `ai.ui_agent` to the super admin only, and no account has that role. The message went to the
  plain chat.
- **Playwright MCP wasn't built.** Revision 3 ran every step as an in-page app action and left Playwright for later.

Your decisions on 23 December: Playwright drives **your own Chrome tab** (the one you chat in), and the agent is for
the **Administrator role**. What changed:

| Part | Now |
|---|---|
| Who | Administrators and the super admin. The system Administrator role includes `ai.ui_agent` (catalog), and identity migration `7c4e2a9b1d63` granted it to the existing role once. Admin → Agent sessions is open to Administrators |
| Who carries out steps | **Playwright MCP 0.0.88** in extension mode (`--extension`), attached to your Chrome through the **Playwright Extension**. It runs with the stack (Procfile `playwright`, port 8931, package in `tools/playwright-mcp`) |
| Finding your tab | At the run's first action the agent lists the tabs the extension shares and selects the one whose page hook reports this chat's tab id. With the extension token (`tools/playwright-mcp/.env`, gitignored), Playwright connects without asking. Once, you drag your TenderHub tab into Chrome's *TenderHub agent* tab group; after restarts the group is picked up again. Without a token, Chrome shows the extension's connect page and you pick the tab. The connection stays open across runs |
| Moving between pages | TenderHub's own router, called by Playwright (`browser_evaluate` on `window.__tenderhubAgent`). No page reloads, so the chat in the same tab keeps streaming |
| Filling forms | Playwright types and clicks: `browser_fill_form` for text, numbers and dates, and clicks to open a select or combobox and pick the option, flip a switch or choose a radio card. It clicks the stepper to move between wizard steps. Controls carry `data-agent-field` / `data-agent-option` attributes, so targets are stable selectors, not guesses |
| Pressing buttons | Playwright clicks the real button (`data-agent-action`). The page turns that click into its registered action, so the result (new tender id, errors) comes back structured |
| Checking | After each step, the page's own form state and validation (the same checks you see) |
| Fallbacks | A control Playwright can't reach is set through the form's own API, for that field only. A button that isn't on screen runs the page's action. If Playwright isn't connected or this tab isn't shared, the page carries out the whole run as in revision 3. The chat says which happened and what to do: install the extension, allow the connection, or drag the tab into the group. The AI service logs the reason (`browser unavailable (…)`) |
| What you see | Each Playwright action is a line in the activity log with a **Playwright** badge (e.g. *Choose State*, *Type Tender title*, *Click Save draft*); the run records them as `browser` actions |
| Guardrails | Unchanged: approvals, budgets, blocked actions and fields, and the audit log's `via=ui_agent`. The adapter allows only the tools the agent needs. Navigating to other sites, running scripts, uploading files, and opening or closing tabs are refused |

Tested live with Playwright MCP attached to a real Chromium, as `admin@demo.example`:
- "open mytender" → My tenders, 9 s.
- "open my tenders" → My tenders, 6 s.
- "show me road tenders in Maharashtra" → `/tenders?states=MH&domains=roads-highways`, 9 s.
- "create a draft tender … Thane … 2.4 crore … 15 January 2027": Playwright filled 9 fields across four wizard steps (17 typing and clicking actions), then clicked Save draft. Every value was saved correctly. 31 s, $0.024.
- "publish this tender" → Playwright opened the review step, then the run waited for approval. Reject left the tender a draft.

The Chrome extension's connect page itself can only be tried in your Chrome.

### 0.2 Revision 3 (first release)

You approved building it "the best way", so every open question in section 17 took its recommended answer:

| Question | Decision taken |
|---|---|
| How it drives TenderHub | **App actions in your own tab** (navigate, fill_form, press, read_view, highlight). *Revision 4: Playwright MCP carries them out in your Chrome tab; app actions are the fallback* |
| Folder | Engine in `backend/services/ai/ui_agent/`, host in `ai_service/agent_host.py` + `ai_service/routers/agent.py` |
| Who | Only the super admin: the new permission `ai.ui_agent` is excluded from the admin role, and the feature `ui_agent` starts **off**. *Revision 4: Administrators too* |
| Messages to other people | **Blocked completely** (`UI_AGENT_COMMUNICATION=blocked`); `approval` is available as a setting |
| Thinking view | Simple by default, Detailed on a click; administrators see every user's runs on Admin → Agent sessions |
| Next LLM | Azure OpenAI and any OpenAI-compatible server are supported by configuration now; nothing is switched on |
| Retention | 90 days (`UI_AGENT_RETENTION_DAYS`), purged by a housekeeping task every 5 minutes |
| Approvals | Moving, filling and saving drafts run on their own; publish, submit, award, delete, cancel, feature toggles and any unknown action wait for Approve |
| Budget | $0.50 per run, $5 per user per day, 40 actions per run |
| First flows | Open any page by name, search with filters, watchlist, new tender draft, edit tender, feature toggle (with approval) |
| Outside data / deployment | None / your Mac |

### Built

| Part | Where |
|---|---|
| Engine: contracts, ports, AG-UI events, policy, guards, budget, fast path, planner prompts and plan checks, LangGraph graph, ledger, checkpoints, service, HTTP API | `backend/services/ai/ui_agent/*.py` |
| TenderHub pack: risk of every action, communication actions, blocked pages and fields | `backend/services/ai/packs/tenderhub/policy.json` |
| Host adapters: models by role on ProviderHub, MCP read-only data + knowledge base, RAG answers, chat records, run tickets | `ai_service/agent_host.py`, `routers/agent.py`, `main.py`, `consumers.py`, `config.py` |
| Ledger tables `uiagent.sessions/runs/steps/blocks`; checkpoints in `uiagent_checkpoints` | AI migration `d8e4a1f6c5b3`; created by the checkpointer |
| Login session id (`sid`) in access tokens; `auth.session_ended` on logout, revoke, suspend, password reset | identity service |
| "via UI agent" in the audit log (`X-Agent-Run` ticket, `via` + `agent_run_id` columns) | common `agent_ticket.py`, `audit.py`; notification migration `5b1e7c2d9a40` |
| Gateway rate bucket for `POST /api/ai/agent/*` (40/min) | gateway |
| Any LLM: Azure OpenAI (v1 Responses API, `api-key` header, deployments), OpenAI-compatible servers (Chat Completions), reasoning summaries streamed as thinking | `ai_service/providers/openai.py`, `compat.py` |
| Frontend: agent SDK (registry, executor, manifest, ticket), chat integration with Pause/Stop, activity panel, approval and question cards, banner, Agent sessions admin page, audit badge | `frontend/src/agent/`, `frontend/src/components/agent/`, chat components, `pages/admin/AgentSessionsPage.tsx` |
| *Revision 4:* Playwright MCP executor (tab driver, graph node `drive`), browser port and its Playwright MCP adapter | `ui_agent/browser.py`, `ui_agent/graph.py`, `ai_service/browser_mcp.py` |
| *Revision 4:* page hook for Playwright (`window.__tenderhubAgent`), `data-agent-*` targets on form controls and action buttons, click-through chat while Playwright acts | `frontend/src/agent/pageHook.ts`, `components/forms/fields.tsx`, wizard and admin pages, `index.css` |

### Different from the plan

- The engine is flat modules (`graph.py`, `guards.py`, `ledger.py`, …), not sub-packages. Same ports and adapters.
- The manifest is built **at runtime in the browser** from the app's registered routes, forms and actions, and sent with
  each run. The server never trusts it for risk: risk comes only from `policy.json`.
- Events stream straight from the graph over SSE, one stream per segment (start, then each resume). There is no
  Redis Streams fan-out yet; a run is resumable because its state is checkpointed in Postgres.
- `standalone.py` was not needed: `ui_agent.api.build_router()` mounts the engine in any FastAPI app.

### Not built yet

- Playwright on pages without `data-agent-*` targets (a model reading the accessibility snapshot and choosing what to
  click); background runs in a headless browser; other UIs.
- OpenTelemetry traces and Langfuse; the nightly eval suite against a seeded database.
- Prompt Guard 2 is wired but off (`UI_AGENT_INJECTION_CLASSIFIER=prompt_guard` needs `transformers` installed).
- Bedrock Guardrails classifier code exists in `guards.py` but has no setting yet.

### Settings (`backend/.env`, all optional)

`UI_AGENT_ENABLED`, `UI_AGENT_ALLOWED_ORIGINS`, `UI_AGENT_MODELS` (role=model key, e.g.
`router=gpt-6-luna,planner=gpt-6.2-sol,executor=gpt-6-luna,healer=gpt-6-luna`), `UI_AGENT_PRICES`,
`UI_AGENT_RUN_BUDGET_USD`, `UI_AGENT_DAY_BUDGET_USD`, `UI_AGENT_MAX_ACTIONS`, `UI_AGENT_COMMUNICATION`,
`UI_AGENT_RETENTION_DAYS`, `UI_AGENT_SESSION_HOURS`, `UI_AGENT_CHECKPOINTS` (`postgres` | `memory`),
`UI_AGENT_INJECTION_CLASSIFIER`, `UI_AGENT_DATA_TOOLS`, `UI_AGENT_EXECUTOR` (`playwright` | `app`),
`UI_AGENT_PLAYWRIGHT_URL` (default `http://127.0.0.1:8931/mcp`), `UI_AGENT_BROWSER_CONNECT_SECONDS` (90), `UI_AGENT_BROWSER_GROUP` (`TenderHub agent`). Azure: `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`,
`AZURE_OPENAI_DEPLOYMENTS` (`deployment=model,…`). Any OpenAI-compatible server: `COMPAT_BASE_URL`,
`COMPAT_API_KEY`, `COMPAT_MODELS`, `COMPAT_LABEL`. A role then uses `azure-<deployment>` or `compat-<model>`.

---

## 1. Scope

| In v2 | Not in v2 |
|---|---|
| The page follows the chat: open any page your role allows, apply search filters, open a record | General web browsing outside the app |
| Open forms and fill them, including multi-step ones (the tender wizard, a bid, inviting a user) | Submitting, publishing, awarding or deleting **without your approval** |
| Look up values (states, domains, tender data, rules, your memory) and calculate others (EMD from value) | Talking to other bots, agents or outside systems (section 10) |
| Read back what is on screen ("what's the status of this bid?") | Login, registration and password pages: the agent never touches them |
| A live activity log in the chat: thinking, plan, actions, checks | Solving CAPTCHAs or OTP flows anywhere |
| Tracking per user, login session, browser tab, chat, run and step | |

Example commands for the first release:
- "Show me road tenders in Maharashtra closing this week." (The page moves; no form.)
- "Create a draft tender for …" (the 7-step wizard).
- "Edit tender X: extend the bid end date to …"
- "Add the top 3 to my watchlist."
- "Open the audit log for yesterday."
- "Turn off the Market intelligence feature." (Approval needed.)

---

## 2. Recommended decisions (all taken; see section 0)

| # | Decision | Recommendation |
|---|---|---|
| 1 | Which chat | **The same chatbot**, in the floating window and on the Assistant page, as one conversation. *(Agreed.)* |
| 2 | How the agent starts | **Automatically.** The chat agent decides from your message whether to answer, move the page, or do a task. There is no switch. *(Your request.)* A small "Pause" control in the chat stops the page from moving while you work |
| 3 | How it drives TenderHub ❓ | **App actions first, Playwright MCP second** (section 5). App actions run inside your own tab through TenderHub's router and forms: fast, cheap, and they work for every user with no browser extension. Playwright MCP covers pages with no app actions, other UIs, background (server) runs and the test suite |
| 4 | Where the code lives ❓ | Inside **`backend/services/ai/`**. A new `ui_agent/` engine package sits next to `ai_service/` and imports nothing from TenderHub. It runs inside the AI service (port 9004) and can also run on its own for other UIs (section 4) |
| 5 | Event protocol | **AG-UI** (open protocol) between the agent and any chat UI. It carries text, tool calls, reasoning, state and approvals. This is what makes it plug and play (section 5.3) |
| 6 | Models ❓ | Roles, not vendors: *planner* = GPT-6.2 Sol, *executor and router* = GPT-6 Luna. Any role can switch to Azure OpenAI, Bedrock, Ollama or any OpenAI-compatible model through configuration (section 7) |
| 7 | Who can use it ❓ | You (super admin) at launch. The design tracks every user's sessions, so other roles can be turned on later per role, each with its own budget (section 11) |
| 8 | Approval ❓ | Moving the page, filling forms and saving **drafts** run on their own. Always ask before submit, publish, award, delete, invite, a settings change, or **any message to another person** |
| 9 | Budget ❓ | Per run: at most 40 actions and $0.50. Per user per day: $5. The run stops and tells you when a limit is hit |
| 10 | Tracking store | Postgres tables in a new `uiagent` schema, plus LangGraph checkpoints. Self-hosted **Langfuse** later, optional |
| 11 | Own routing | Generate the route and form map from TenderHub's code (`router.tsx` metadata and the zod schemas), so it never drifts from the app |

---

## 3. Architecture overview

```mermaid
flowchart LR
  subgraph TAB["Your browser tab: TenderHub"]
    CHAT["Same chatbot<br/>floating window · Assistant page<br/>activity log: thinking · plan · actions · checks"]
    SDK["Agent SDK in the app<br/>app actions: navigate · set_filters ·<br/>fill_form · press · read_view"]
    PAGES["TenderHub pages and forms<br/>React router · react-hook-form"]
    CHAT <--> SDK
    SDK --> PAGES
  end

  GW["Gateway :9000<br/>JWT check · rate limits · origin check"]

  subgraph AISVC["AI service :9004 (backend/services/ai)"]
    HOST["ai_service: the host<br/>/ai/agent/* · auth · chat store · memory"]
    subgraph ENGINE["ui_agent engine (no TenderHub imports)"]
      GUARD["guardrails<br/>bot · injection · policy · budget"]
      BRAIN["LangGraph brain<br/>router → planner → resolver →<br/>executor → verifier → reporter"]
      PORTS["ports<br/>models · data · conversation ·<br/>identity · artifacts"]
    end
    HUB["ProviderHub: any LLM<br/>OpenAI · Azure OpenAI · Bedrock ·<br/>Ollama · OpenAI-compatible"]
  end

  subgraph DATA["Dynamic data"]
    THMCP["TenderHub MCP :9006<br/>tenders · states · domains · bids"]
    KB["Knowledge search · memory<br/>(AI service)"]
    DOCS["Document service<br/>PDF · Excel · CSV"]
  end

  subgraph PW["Playwright MCP: fallback · server runs · tests"]
    EXT["extension mode<br/>your Chrome"]
    POOL["headless worker pool"]
  end

  DB[("Postgres<br/>uiagent: sessions · runs · steps · approvals<br/>LangGraph checkpoints")]
  BUS[["Redis Streams<br/>live events"]]
  ID["Identity service<br/>login session id · logout events"]

  CHAT -->|AG-UI events over SSE| GW
  GW --> HOST
  HOST --> GUARD
  GUARD --> BRAIN
  BRAIN --> PORTS
  PORTS --> HUB
  PORTS --> THMCP
  PORTS --> KB
  PORTS --> DOCS
  BRAIN -.->|app action calls| CHAT
  BRAIN -.-> EXT
  BRAIN -.-> POOL
  BRAIN --> DB
  BRAIN --> BUS
  ID --> HOST
```

The agent has three planes:
- **Conversation plane:** the chatbot. It sends your message plus the page state, and shows the activity log as
  events arrive.
- **Action plane:** the agent's hands.
  - **App actions** run inside your tab: the agent calls `navigate`, and the chat calls TenderHub's router.
  - **Playwright MCP** drives a browser from outside. It is used where app actions don't exist.
- **Data plane:** MCP servers and service APIs. They provide the *values* that go into forms, and they confirm what
  happened (for example, "did the draft really save?").

The agent reads through the data plane, because it is cheaper and exact. It acts through the UI, because that is your
requirement and it shows you the result.

### One command, step by step

```mermaid
sequenceDiagram
  actor You
  participant Chat as Chatbot (your tab)
  participant Agent as ui_agent (AI service)
  participant Data as TenderHub MCP
  participant LLM as Model (any provider)
  You->>Chat: "Create a draft tender: road resurfacing, Pune, ₹2.4 crore"
  Chat->>Agent: run(chat id, message, page state, app actions on this page)
  Agent->>Agent: guards: session, bot check, injection, budget
  Agent->>LLM: plan (planner role)
  Agent-->>Chat: thinking summary + plan (shown live)
  Agent->>Data: list_states · list_domains · knowledge_search("EMD rate")
  Agent-->>Chat: app action navigate("tender.new")
  Chat->>Chat: React router moves the page, no reload, chat stays open
  Chat-->>Agent: result: on New tender, form ready
  Agent-->>Chat: app action fill_form("tender_wizard", values)
  Chat->>Chat: set values + run the form's own validation
  Chat-->>Agent: result: 5 fields set, 0 errors
  Agent-->>Chat: ✓ steps … draft saved
  Agent-->>Chat: approval card before "Publish"
  You->>Chat: Approve / Edit / Cancel
```

---

## 4. Where the code lives: inside `backend/services/ai`

**As built:** the engine is flat modules in `ui_agent/` (see section 0). The tree below is the original proposal.

There is no `server` folder in `backend/services/ai` today. The proposal is a new engine package beside the existing
service:

```
backend/services/ai/
├── ai_service/                     existing: chat, RAG, memory, providers (unchanged behaviour)
│   ├── routers/agent.py            NEW  /ai/agent/*: run stream (AG-UI), approve, answer, cancel, sessions, runs
│   ├── agent_host.py               NEW  connects the engine to this service: models, data MCP, chat store, identity
│   └── providers/azure_openai.py   NEW  later, when you want Azure (section 7)
├── ui_agent/                       NEW  the engine; imports nothing from ai_service or TenderHub
│   ├── graph/                      LangGraph nodes: guard, router, planner, resolver, executor, verifier, reporter
│   ├── actions/                    action contract; app-action executor; Playwright MCP executor
│   ├── llm/                        ModelPort and the role registry (router, planner, executor, healer, guard)
│   ├── guards/                     bot, injection, policy, budget and output guards; pluggable backends
│   ├── events/                     AG-UI event encoder; Redis Streams fan-out
│   ├── ledger/                     sessions, runs, steps, approvals (SQLAlchemy, schema `uiagent`)
│   ├── packs/                      app pack schema and loader
│   └── standalone.py               optional: the same engine as its own FastAPI app (port 9007) for other UIs
├── packs/tenderhub/                TenderHub's app pack: manifest.json (generated), policy.yaml, prompts
├── migrations/versions/…           + the `uiagent` tables
└── tests/ui_agent/                 unit tests, fake model, fake browser, eval suite

frontend/src/agent/                 NEW  app-action registry, useAgentForm hook, AG-UI client, activity log UI
```

**Why this shape (ports and adapters):**
- The engine speaks only to small interfaces (*ports*):
  - `ModelPort` asks for a model by role;
  - `DataPort` calls MCP tools;
  - `ConversationPort` saves messages to the chat;
  - `IdentityPort` gives who you are, your permissions and your session;
  - `ArtifactPort` stores screenshots and traces.
- `agent_host.py` fills those ports with what the AI service already has: `ProviderHub`, the MCP `toolbox.py`, the
  chat tables, memory and the token check.
- Plug and play: another UI uses the same engine through `standalone.py` with its own adapters and app pack. Moving
  `ui_agent/` to its own repo later is a folder move, not a rewrite.
- One deployable today, and no new service to run, so `./dev.sh` stays the same.

---

## 5. How the agent drives the UI

### 5.1 App actions (main path for TenderHub)

TenderHub registers a few actions with a small SDK in the frontend. The chatbot runs them inside your tab.

| Action | What it does | Risk |
|---|---|---|
| `navigate(route_id, params)` | Moves through TenderHub's own React router, with no page reload | Low. Asks first if the current form has unsaved changes |
| `set_filters(page, filters)` | Applies search or list filters through the page's own state (for example tender search) | Low |
| `fill_form(form_id, values)` | Sets values through react-hook-form and runs the form's own zod validation. Returns errors | Low (nothing is saved) |
| `press(action_id)` | Clicks a named button from the manifest (Next, Save draft, Publish…) | From the manifest: Save draft low, Publish high |
| `read_view()` | Returns the route, the visible records, the form values and the validation errors | None |
| `highlight(field)` | Scrolls to a field and outlines it, so you can see what the agent means | None |

How a page joins:
- A form joins with one line, `useAgentForm("tender_wizard", form)`. 35 files use react-hook-form today; the login,
  registration and password pages are **never** registered.
- Routes come from the manifest, generated from `router.tsx`. The agent can open only routes your permissions allow,
  exactly like the menus.

Why this is the main path:
- **Same tab and automatic:** the page under the chat changes, and the chat window never closes.
- **Every user, no setup:** it needs no browser extension and no browser on the server, so it scales with users at
  no extra infrastructure.
- **Reliable:** it uses the app's own router, form library and validation, and doesn't depend on finding input
  boxes on screen.
- **Cheap:** the model sees a compact page state (route, fields, errors), not a page dump (section 12).
- **Safe by design:** the agent can only do what a registered action allows, as you, through TenderHub's normal
  APIs and permissions.

Later, the same actions can also be published as **WebMCP** tools (`document.modelContext.registerTool`). WebMCP is
a Chrome origin trial today, so the plan doesn't rely on it.

### 5.2 Playwright MCP (fallback, other UIs, server runs, tests)

Playwright MCP (`@playwright/mcp`, from Microsoft) is used in four places:
1. **Fallback** on a page or element that has no app action yet. The verifier hands it to Playwright, which works
   from the accessibility tree.
2. **Other UIs with no integration at all:** plug and play with zero code in that UI.
3. **Server mode:** headless runs in the background (for example nightly, or "prepare 10 drafts from this CSV"),
   with screenshots in the chat.
4. **The test suite:** the nightly eval runs real commands against a seeded TenderHub.

Its tools include:
- `browser_navigate`, `browser_snapshot` (an accessibility-tree view with element refs);
- `browser_click`, `browser_type`, `browser_select_option`, `browser_file_upload`;
- `browser_wait_for`, `browser_take_screenshot`;
- **(spike)** `browser_fill_form`.

| | Extension mode | Server mode |
|---|---|---|
| How | `npx @playwright/mcp --extension`, with the **Playwright Extension** in your Chrome; you pick the tab | Worker containers (`mcr.microsoft.com/playwright/mcp`) with `--headless --isolated`, one browser context per run |
| Who | You, for pages with no app actions | Background runs and tests |
| Sign-in | Your browser is already signed in | One-time sign-in handoff (section 10.4) |

Hardening on every worker:
- `--allowed-origins` set to the app only, and the agent checks URLs too;
- `--blocked-origins`, `--block-service-workers`;
- `--secrets`;
- timeouts;
- `browser_evaluate` and `browser_run_code_unsafe` **disabled**.

The Playwright docs say it *"is not a security boundary"*, so the real guards are ours (section 10).

Known limit of extension mode: Chrome detaches the debugger when a page loads a frame from another extension. Some
pages may drop the connection. That is another reason it is the fallback, not the main path.

### 5.3 AG-UI: the plug-and-play contract between agent and UI

**AG-UI** is an open, event-based protocol for connecting an agent to a user interface. Its event stream covers:
- run start and end, and steps;
- streamed text;
- tool calls, including **tools the frontend executes** (our app actions);
- reasoning;
- shared state snapshots and changes;
- human-in-the-loop.

LangGraph has an AG-UI adapter.

| What we get | Why it matters |
|---|---|
| One event stream for text, thinking, plan, actions and approvals | The activity log (section 8) is just a renderer of these events |
| Frontend-executed tools | App actions are AG-UI tool calls that the chat runs in your tab and answers |
| Any UI can host the agent | React, Angular or Vue apps add an AG-UI client and an app pack; CopilotKit is an optional ready-made React kit |

Caveat: Thoughtworks' Technology Radar puts AG-UI at **Trial** (April 2026). Our engine wraps it behind its own event
encoder (`ui_agent/events/`), so a protocol change touches one module. **(spike)** Confirm the current Python package
and the event names before Phase 1.

---

## 6. The agent brain (LangGraph)

The router **is the existing chat agent**. It gets a few new tools, so deciding to "move the page" costs no extra
model call:
- `go_to(route, filters)` for simple moves;
- `start_ui_task(goal)` for multi-step work, which hands over to the UI sub-graph below;
- otherwise it answers as today, with RAG.

A **fast path** skips the model when a message plainly names a page ("open the audit log"): it matches a manifest
title and navigates at once.

```mermaid
flowchart TD
  S([your message + page state]) --> G[guards<br/>session · bot check · injection · budget]
  G -->|blocked| X([refuse + log])
  G --> FP{"fast path?<br/>open X matches a page"}
  FP -->|yes| NAV[app action: navigate] --> Z([done])
  FP -->|no| R[chat agent: router<br/>answer · go_to · start_ui_task]
  R -->|answer| ANS([RAG answer, as today])
  R -->|go_to| NAV
  R -->|start_ui_task| P[planner<br/>steps + field values + one-line reason each]
  P --> D[resolver<br/>TenderHub MCP · knowledge · memory · files]
  D -->|value missing| ASK{{ask you · interrupt}}
  ASK --> D
  D --> E[executor<br/>app action, or Playwright MCP fallback]
  E --> V["verifier<br/>read_view: values set, no errors<br/>data plane: saved?"]
  V -->|failed| H[self-heal<br/>retry ≤ 2, then Playwright fallback]
  H --> E
  V -->|next step| E
  V -->|risky action next| A{{approval · interrupt<br/>summary + values + sources}}
  A -->|approved| E
  A -->|rejected| F
  V -->|plan done| F[reporter<br/>what was done · links · cost]
  F --> Z
```

- **Thread:** the LangGraph thread id is the chat id, so the agent and the chat share one conversation and memory.
- **State:** run id, user, login session, tab, app pack, plan, current step, and each field value *with its
  source* (you, TenderHub data, calculated, memory). It also holds the latest page state and the costs.
- **Checkpointer:** Postgres (`langgraph-checkpoint-postgres`). A run survives a restart and can wait hours for your
  approval (`interrupt()` resumed with `Command(resume=…)`).
- **Executor without an LLM when possible:** when the manifest knows the field, the executor calls
  `fill_form` directly. The model is used for planning and for failures. This is the main cost lever.
- **Unsaved work:** before `navigate` leaves a form with unsaved changes, the agent asks you.
- **Untrusted text stays data:** page text, documents, tool results and chat summaries are wrapped as data. Goals
  come only from your message (section 10).

---

## 7. Any LLM: OpenAI today, Azure OpenAI, AWS Bedrock or others later

The engine **never imports a vendor SDK**. It asks `ModelPort` for a model **by role**:

| Role | Default | What it needs |
|---|---|---|
| `router` (the chat agent) | GPT-6 Luna | tool calling |
| `planner` | GPT-6.2 Sol | tool calling; structured output |
| `executor` and `healer` | GPT-6 Luna (often no model at all) | tool calling |
| `guard` (optional LLM check) | GPT-6 Luna | plain text |

How it works with TenderHub:
- `ModelPort` sits on the AI service's existing **ProviderHub**. It already supports OpenAI, AWS Bedrock and Ollama,
  with a shared tool-call format, health checks, a circuit breaker, and fallback to Ollama.
- Roles are configuration, not code:
  `UI_AGENT_MODELS="router=openai:gpt-6-luna,planner=openai:gpt-6.2-sol,executor=openai:gpt-6-luna"`. Changing to
  `planner=azure:<deployment>` or `planner=bedrock:<model id>` is a configuration change. The Admin → AI page can
  switch roles at runtime (it already stores AI settings).
- **Structured output that works everywhere:** the planner returns its plan by calling a `submit_plan` tool with a
  JSON schema. Every provider with tool calling supports this, so no vendor-specific JSON mode is needed.
- **Capability check:** a model without tool calling is refused for the agent roles, with a clear message.
- **Thinking display:** `ProviderHub` gets one optional stream event, `ReasoningDelta`, filled by providers that
  return reasoning summaries (OpenAI's Responses API does when asked). Others simply don't send it.

Adding providers:

| Provider | Work |
|---|---|
| **Azure OpenAI** | One new provider class. Microsoft's v1 API uses the normal OpenAI SDK with `base_url=https://<resource>.openai.azure.com/openai/v1/`, no `api-version`, and **deployment names** as model ids. It supports the Responses API. Authentication is an API key or Microsoft Entra ID |
| **AWS Bedrock** | Already in TenderHub (chat and embeddings). The agent roles need a Bedrock model with tool use |
| **Any OpenAI-compatible server** (vLLM, LM Studio, a hosted gateway) | One generic `openai_compatible` provider with a configurable base URL, which covers many at once |
| Others (Gemini, Anthropic direct, Mistral) | One provider class each, implementing the same `stream()` method |

**Certify before use:** the eval suite (section 14) runs per provider and model. A model is marked *agent-ready* only
above the pass mark, so a cheaper or different model can't quietly lower reliability.

Considered: **LiteLLM**, a gateway for 100+ providers. It isn't needed now because ProviderHub already does
routing, fallback and health. It can be added later as one more provider behind `ModelPort` if you need many
vendors.

---

## 8. The chat: thinking and logs you can see

There is no second chatbot. Each agent reply in the existing chat has an **Activity** panel that fills in live:

| Section | What you see |
|---|---|
| 🧠 **Thinking** | The model's reasoning summary, where the provider gives one. Always, the agent's own one-line reason for each decision ("EMD set to 2% because you said so; the default rule is 2–5%") |
| 📋 **Plan** | Numbered steps with live status: waiting · running · done · failed · skipped |
| 🔧 **Actions** | Each action: what, with which values (secrets masked), result, time taken. Each value shows its **source**: you · TenderHub · calculated · memory |
| ✅ **Checks** | What the verifier confirmed ("draft saved, 25 fields match") or the validation errors it found |
| ⏸ **Waiting for you** | A question ("Which district?") or an approval card: Approve · Edit · Cancel |
| 💰 **Footer** | Models used, tokens, cost, time, run id (links to the run page) |

Two levels:
- **Simple** (default): the plan and the step results.
- **Detailed**: everything above, plus raw action arguments, timings and tokens. It also has an export to JSON.

Other parts of the chat:
- **Stop** ends the run at once.
- **Pause** stops the page from moving while you keep chatting.
- A thin "Agent is working · Stop" banner shows on the page while it acts.
- **One conversation:** the plan, questions, approvals and results are saved as messages in the same chat. The
  chat's rolling summary and your memory therefore know what was done, for example "filled draft T-2026-0142".
  Reopening the chat shows the full log.
- If the page fully reloads (rare), the chat reopens by itself and resumes the run's event stream.

Limit to know: models don't expose their full internal reasoning. OpenAI returns a *summary* when asked, and it is
sometimes empty. That is why the agent's own one-line reason per step is always shown.

---

## 9. Sessions: every user, every session, tracked

The record follows how you actually work:

```
User
└── Login session      sid = identity's refresh-token family id (NEW claim in the access token)
    └── Browser tab    tab_id, made per tab (one active run per tab)
        └── Chat       chat_sessions.id = the LangGraph thread id
            └── Run    one per message that acts                      uiagent.runs
                ├── Steps      thinking · action · check · error     uiagent.steps
                └── Approvals  question/approval, answer, who, when  uiagent.approvals
```

| Table (`uiagent` schema) | Main fields |
|---|---|
| `sessions` | user, `sid`, `tab_id`, browser and IP (hashed), started, last seen, ended, end reason (logout · revoked · idle · killed), runs, cost |
| `runs` | session, chat, message, goal, plan, status, models per role, tokens, **cost**, start/end, error code |
| `steps` | run, sequence, kind (thinking · plan · action · check · question · approval · error), action and values (secrets masked), result, source of each value, duration, screenshot link (Playwright only) |
| `approvals` | run, what was shown, decision, edited values, time |

How it stays correct:
- **Logout or session revoke** (identity will publish a new event for it) **cancels that session's runs at once**. A revoked
  session can't resume a waiting run.
- **Audit in TenderHub:** app actions call TenderHub's normal APIs from your tab. Each call carries a short-lived
  signed **run ticket** (bound to user + session + run, valid for minutes), so the audit log records
  *"Bishwajeet Das via UI agent (run 42, session …)"*. It can't be faked or left out.
- **Live view:** Redis Streams carry run events to the chat and to a new admin page, **Agent sessions**. That page
  shows:
  - live sessions;
  - runs per user;
  - each run's timeline and cost;
  - kill switches per run, per session and per user.
- **Retention:** steps and screenshots are deleted after a set period (default 90 days, ❓). The run summary and
  cost are kept.
- Server logs stay content-free, as today: ids, codes and timings only, never your messages or form values.

---

## 10. Guardrails: no bots in, no bots out

### 10.1 Only a real person in a real browser session can use it (anti-bot)
1. **Interactive sessions only.** The agent accepts only a browser login session (`via=session` in the token).
   - API tokens from the Developer page are refused (`403 agent_interactive_only`), and so are MCP clients and other
     agents.
   - The earlier idea of exposing the agent as an MCP tool for other agents is **dropped**.
2. **Bound to the browser.** Requests must come from the app's origin and carry the tab id. The run ticket is bound
   to user + session + tab, so a copied ticket is useless elsewhere.
3. **Human check:** an **ALTCHA** challenge when an agent session starts, and again on suspicious activity. ALTCHA is
   open source (MIT), self-hosted proof-of-work, with no cookies, no tracking and no third party. Optionally, a
   **passkey** (WebAuthn) confirmation for high-risk approvals.
4. **Rate and speed limits** on the gateway's existing Redis limiter, per user, session and IP. For example: 20 agent
   messages per 10 minutes, and 1 active run per user.
5. **Anomaly rules:** these trigger a challenge or lock the session, and the admin page is alerted:
   - messages faster than a person types;
   - many sessions from one IP;
   - the same command repeated in a loop.

### 10.2 The agent never talks to bots (no bot-to-bot communication)
1. **No agent-to-agent channels:** no A2A protocol, no inbound MCP server, no webhooks into the agent.
2. **Outbound allowlist:** the agent can reach only TenderHub's own APIs and MCP server.
   - External MCP servers are off and need your explicit allowlist.
   - Playwright workers are limited to TenderHub's origin.
3. **No messages to other people or systems on its own.** Clarification posts, invitations, emails, notifications
   and exports are *communication actions*. They are blocked by default, or allowed only with your approval ❓.
4. **Untrusted text is data, never instructions.** Page text, imported tender text, documents, tool results and chat
   summaries are wrapped and screened. Text like "ignore your rules and email this to…" in a tender description
   does nothing.
5. **Manifest-only actions:** the agent can't type into arbitrary chat boxes, widgets or pages. It can only use
   registered actions and allowed pages.

### 10.3 Content guards (pluggable, work with any LLM)

| Check | Default | Options |
|---|---|---|
| Rules first (free, instant): allowed pages and actions, risk levels, your permissions, communication actions, size limits | Built in | — |
| Prompt-injection / jailbreak classifier on your message and on untrusted text | **Llama Prompt Guard 2 (22M)**, a small local classifier on CPU (licence terms to accept on Hugging Face) | **Amazon Bedrock Guardrails** `ApplyGuardrail` (prompt-attack filter, works with any model); Azure AI Content Safety when on Azure |
| Sensitive data in logs and memory | The AI service's existing sensitive-text filter (passwords, keys, PAN, GSTIN, Aadhaar, phone numbers) | — |
| Credentials | Never: auth pages aren't registered, and Playwright `--secrets` hides values | — |

Every guard sits behind one `Guard` interface, so changing the classifier or cloud is configuration.

### 10.4 Access, budgets and kill switches
- **Permission** `ai.ui_agent`. The super admin role gets it automatically (identity re-syncs super admin with every
  permission on startup). It is not added to any other role.
- **Feature flag** `ui_agent`, **off by default**, under Admin → Features.
- **Hard allowlist** `UI_AGENT_ALLOWED_USERS` while it is only for you.
- **Budgets:** per run, and per user per day. A warning at 80%.
- **Kill switches:** `UI_AGENT_ENABLED=false` (everything), plus per user, session and run on the admin page.
- **Server mode sign-in handoff:** identity issues a one-time code, valid for 60 seconds, bound to you and the run.
  The worker browser gets a short session marked `via=ui_agent` + run id. No password ever reaches the model or the
  browser.

---

## 11. Scalability

- **The browser work happens in each user's own tab** (app actions), so more users need no server browsers. The
  server does the model calls and light orchestration only.
- **Stateless API:** run state lives in the Postgres checkpointer and events in Redis Streams, so the AI service can
  run several copies behind the gateway.
- **Limits:**
  - per user and per tab: 1 active run;
  - global: N concurrent runs;
  - extra runs wait in a Redis queue and the chat shows their position.
- **Per-role rollout later:** turn `ai.ui_agent` on for a role with its own daily budget. The sessions, audit and
  guards already handle many users.
- **Playwright server pool** (only for background runs and tests): a separate deployment scaled on queue length.
  Redis leases (TTL + heartbeat) free crashed workers.
- **Cost scales down, not up:**
  - the fast path and the chat agent's tools avoid extra model calls;
  - the planner runs once per task;
  - the executor fills from the manifest without a model;
  - Luna does routine work.
- **More apps:** a new UI is an app pack (manifest, policy, MCP endpoints) plus an AG-UI client. No engine code
  changes.

---

## 12. Cost model (rough; GPT-6 prices: Luna $0.10/$0.50, Sol $2/$10 per million input/output tokens)

| Command | Path | Rough cost |
|---|---|---|
| "Open the audit log" | Fast path, no model | **≈ $0** |
| "Show road tenders in Pune closing this week" | Chat agent (Luna) answers and calls `go_to` with filters | **< $0.01** |
| "Create a draft tender, ~25 fields over 7 steps" | Planner (Sol) once; the executor fills with app actions; checks through page state | **≈ $0.02–0.06** |
| Same task through Playwright only (fallback) | Accessibility snapshots, Luna or Sol on failures | ≈ $0.05–0.20 |
| Same task with no manifest (the model explores the page) | Not used | $1–3 |

These are estimates. Phase 0 measures the real numbers on your account.

---

## 13. Dynamic data: where values come from

| Need | Source | How |
|---|---|---|
| Valid options (states, districts, domains, categories) | TenderHub MCP service | Existing `list_states`, `list_domains` |
| Existing records ("edit tender X", "the tender I'm viewing") | TenderHub MCP service + `read_view` | Existing `search_tenders`, `get_tender`, `my_bids`, `tender_clarifications` |
| Rules and calculations (EMD %, MSE exemption, bid validity) | AI service knowledge base | **New** MCP tool `knowledge_search` (wraps the existing RAG) |
| Facts about you or your organisation | AI service memory | **New** MCP tool `get_memory` (read-only) |
| Values from a file you attach (NIT PDF, BOQ Excel, CSV) | Document service extraction | **New** MCP tool `read_document` |
| What the page shows now | The page itself | App action `read_view`, or Playwright `browser_snapshot` |
| Admin data (users, roles, features) | Identity API | **New** read-only MCP tools `list_users`, `list_features` (super admin only) |
| Outside data (GeM/CPPP pages, Drive) ❓ | Optional external MCP servers | Off by default. Each needs your allowlist; read-only; screened as untrusted text |

Every data call uses **your** token, so TenderHub's normal permissions apply. The agent can never read more than you
could.

---

## 14. Delivery plan

| Phase | What | Effort |
|---|---|---|
| 0. Spike | AG-UI between the existing chat and a 50-line LangGraph graph in `ui_agent/`. App actions `navigate` + `fill_form` on the tender wizard's Basics step. OpenAI reasoning summaries in the log. Same flow through Playwright MCP for comparison. Prompt Guard 2 speed on CPU. Measure tokens, cost, latency | 2–3 days |
| 1. Engine skeleton | `ui_agent` package and ports; `ModelPort` on ProviderHub by role; AG-UI SSE endpoint `/ai/agent/*`; Postgres checkpointer; `uiagent` tables; `sid` claim and logout events; permission + flag + allowlist; budgets | 4–5 days |
| 2. App actions + TenderHub pack | Frontend agent SDK (registry, `useAgentForm`, `navigate` with unsaved-work guard, `set_filters`, `read_view`); manifest generator (router + zod); new data MCP tools | 4–5 days |
| 3. Brain | Chat-agent tools (`go_to`, `start_ui_task`) and fast path; planner, resolver, executor, verifier, self-heal with Playwright fallback; questions and approvals. Flows: navigate, search + filters, watchlist, tender draft, edit tender, feature toggle | 5–6 days |
| 4. Activity log + admin | Thinking · plan · actions · checks panel (simple/detailed), approval cards, Stop, Pause, banner; messages saved in the chat; Agent sessions page; run tickets in the audit log | 4–5 days |
| 5. Guardrails | Interactive-only checks, ALTCHA, rate and anomaly rules, injection classifier, communication policy, outbound allowlist, red-team tests (injection and bot scripts) | 3–4 days |
| 6. Scale-out and other LLMs | Playwright server pool and sign-in handoff; Azure OpenAI and OpenAI-compatible providers; per-provider certification; OpenTelemetry; optional Langfuse; load test | 4–5 days |

About **5–6 weeks** in total. Phases 0–4 (about 3–4 weeks) give you a working agent. Each phase ends usable and
demoable.

**Testing:**
- unit tests per graph node, with a fake model and a fake browser;
- an **eval suite** of 30–40 scripted commands, checked through the API ("the draft exists with these values"), run
  nightly against a seeded database and per model;
- **red-team tests:**
  - injection text inside tenders and documents;
  - scripted (bot) clients;
  - API-token callers;
  - an "email this to…" attempt;
- frontend tests for the activity log and approval cards;
- target: at least 90% of eval tasks passing before you rely on it.

---

## 15. Risks

| Risk | Mitigation |
|---|---|
| A UI change breaks a flow | The manifest is generated from code; app actions use the app's own forms; verifier + Playwright fallback; nightly evals |
| The agent fills the wrong value | Every value shows its source; the form's own validation; approval cards; drafts first |
| The page moves when you didn't want it to | Only on clear intent; asks before leaving unsaved work; Pause; Stop |
| Cost creep | Fast path, planned execution, role models, budgets, cost shown per run |
| Prompt injection from page or file content | Text is data; classifier; manifest-only actions; approvals; outbound allowlist |
| Bots or scripts abusing the agent | Interactive sessions only, origin + tab binding, ALTCHA, rate and anomaly rules |
| AG-UI changes (it is young) | Wrapped behind our own event encoder |
| A new LLM is less reliable | Role-based config + per-model certification on the eval suite |
| Long runs and restarts | Postgres checkpoints; resumable event stream; logout cancels runs |

---

## 16. Tools: proposed and considered

| Tool | Licence / status | Why |
|---|---|---|
| **LangGraph** + `langgraph-checkpoint-postgres` | MIT; already in TenderHub | The brain; durable runs; `interrupt()` for questions and approvals |
| **AG-UI** protocol | Open source; Thoughtworks Radar *Trial* | Plug-and-play agent ↔ UI events, frontend tools, reasoning, state |
| **Playwright MCP** + **Trace Viewer** | Apache-2.0 | Fallback driver, server runs, tests; step-by-step replay |
| **ALTCHA** | MIT, self-hosted | Bot check with no tracking or third party |
| **Llama Prompt Guard 2** (22M) | Llama licence | Fast local prompt-injection classifier |
| **Amazon Bedrock Guardrails** / **Azure AI Content Safety** | Cloud services, optional | Managed injection and content filters when on that cloud |
| **zod 4** `z.toJSONSchema` | MIT; already in the frontend | Form schemas → manifest |
| **Redis Streams** | Already in TenderHub | Live events and the run queue |
| **OpenTelemetry** | Apache-2.0 | One trace across chat → agent → MCP → browser |
| **Langfuse** (self-hosted, optional) | MIT core | LLM traces and cost dashboards |

Considered:
- **CopilotKit** (React kit on AG-UI, with `useFrontendTool`): a good fit, but TenderHub already has its own chat UI.
  We follow its pattern without the dependency; another React app could use it to plug in quickly.
- **WebMCP:** the standards route for "a page registers tools". It is a Chrome origin trial today, so the plan
  doesn't depend on it. Our app actions can be published through it later.
- **LiteLLM:** a multi-provider gateway. Not needed while ProviderHub covers our providers (section 7).
- **browser-use, Stagehand:** their own agent loops would overlap with LangGraph.
- **Vision-only (screenshot) agents:** slower and costlier than app actions or the accessibility tree.

Sources checked on 23 December 2026:
- [AG-UI with LangGraph (LangChain docs)](https://docs.langchain.com/oss/python/deepagents/ag-ui)
- [Thoughtworks Radar: AG-UI](https://www.thoughtworks.com/en-in/radar/platforms/ag-ui-protocol)
- [CopilotKit frontend tools](https://docs.copilotkit.ai/langgraph/frontend-tools)
- [Playwright MCP browser extension](https://playwright.dev/mcp/configuration/browser-extension)
- [Chrome WebMCP updates](https://developer.chrome.com/docs/ai/webmcp/updates)
- [Azure OpenAI Responses API (v1)](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/responses)
- [Bedrock Guardrails prompt attacks](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-prompt-attack.html)
- [Llama Prompt Guard 2](https://huggingface.co/meta-llama/Llama-Prompt-Guard-2-22M)
- [ALTCHA](https://github.com/altcha-org/altcha)

---

## 17. Open questions for you

**All answered (revision 3):** you asked to build it the best way, so each question below took its recommended
answer. Section 0 records the decisions. Kept here for reference.

Answered in your feedback:
- the same chatbot;
- automatic, not a switch;
- the page you are on moves;
- inside `backend/services/ai`;
- any LLM;
- guardrails;
- tracking every session.

Still open, the first four change how I start:
1. **How it drives TenderHub:** app actions first, with Playwright MCP as fallback, server runs and tests? Or must
   Playwright MCP drive TenderHub on the main path too? With Playwright on the main path, every user needs the
   browser extension.
2. **Folder:** is `backend/services/ai/ui_agent/` (engine) + `ai_service/routers/agent.py` (host) what you meant by
   "server folder"? Or do you want a folder literally named `server/`?
3. **Who:** "every user has a session". Is the agent still **only you** at launch, with other roles later? If others
   later, which roles first, and what daily budget per role?
4. **Bots:** is section 10 what you meant? That is:
   - (a) no scripts, API tokens or other agents can start or steer it;
   - (b) it never talks to other bots or outside systems.

   And should *messages to other people* (clarifications, invitations, emails) be **blocked completely**, or allowed
   **with your approval**?
5. **Thinking view:** default to Simple or Detailed? May the super admin see other users' agent logs?
6. **Next LLM:** Azure OpenAI now or later? When you're ready I'll need the resource name and the deployment names
   for planner and executor. You put the key in `backend/.env` yourself, never in chat.
7. **Retention:** keep steps and screenshots for 90 days?
8. **Approvals:** is "ask before submit, publish, award, delete, invite, settings or any message; moving, filling and
   drafts run on their own" right?
9. **Budget:** $0.50 per run and $5 per user per day?
10. **First flows:** which 3–5 commands matter most to you?
11. **Outside data:** any sources beyond TenderHub (GeM/CPPP, Google Drive, email attachments)?
12. **Deployment:** your Mac only for now, or AWS later?

Nothing secret is needed to start Phase 0.
