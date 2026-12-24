# UI agent: API, events and actions (contract)

The UI agent lives in `backend/services/ai/ui_agent/` (engine) and is served by the AI service under `/ai/agent/*`
(`/api/ai/agent/*` through the gateway). The chat UI talks to it with **AG-UI-style events over SSE**. This file is
the contract between the engine and any UI. TenderHub's web app is the first client.

Plan and architecture: [V2_UI_AGENT_PLAN.md](V2_UI_AGENT_PLAN.md).

## 1. Who can call it

Every endpoint needs:
- a signed-in **browser session**: an access token with `via=session` and a `sid` claim. API tokens get
  `403 agent_interactive_only`;
- permission `ai.ui_agent`, `403 forbidden` otherwise;
- feature `ui_agent` enabled, `403 feature_disabled` otherwise;
- an allowed **Origin** header (the app's origins), `403 agent_origin`;
- `UI_AGENT_ENABLED=true` and the user not blocked by an admin, `403 agent_disabled`.

Run endpoints also need a **verified agent session** for this browser tab: `403 agent_challenge_required` until the
tab has solved the bot check (section 3).

Admin endpoints (`/ai/agent/admin/*`) also need an administrator role (`admin` or `super_admin`).

The `Origin` check applies to `POST` and `PUT` (browsers don't send `Origin` on same-origin `GET`). Other errors:

| Status | Code | When |
|---|---|---|
| 403 | `agent_challenge_failed` | the bot-check proof is wrong, expired or already used |
| 429 | `agent_rate_limited` | too many runs (20 per 10 minutes) or new sessions from one IP (12 per hour) |
| 409 | `agent_wrong_tab` | resume or cancel from a tab that didn't start the run |
| 409 | `agent_not_waiting` | the run isn't waiting for that interrupt (already answered, cancelled or finished) |
| 422 | `agent_wrong_answer` | the resume `kind` doesn't match the interrupt (`action` → `action_result`, `approval` → `approval`, `question` → `answer`) |
| 404 | `not_found` | the run or chat isn't yours |

Repeating the same message or sending very fast ends the tab's verified session (`agent_challenge_required`): the tab
solves the check again, which a person never notices.

## 2. Endpoints

| Method and path | Body | Answer |
|---|---|---|
| `GET /ai/agent/status` | — | `AgentStatus` |
| `GET /ai/agent/challenge` | — | ALTCHA challenge `{algorithm, challenge, maxnumber, salt, signature}` |
| `POST /ai/agent/sessions` | `{tab_id, proof}`. `proof` is the base64 ALTCHA payload | `{session_id, tab_id, verified_at, expires_at}` |
| `POST /ai/agent/runs` | `RunIn` | SSE stream (section 4) |
| `POST /ai/agent/runs/{run_id}/resume` | `ResumeIn` | SSE stream |
| `POST /ai/agent/runs/{run_id}/cancel` | `{tab_id}` | `{status: "cancelled"}` |
| `GET /ai/agent/runs?chat_id=…` | — | `RunOut[]`: the runs of one chat, with steps, oldest first |
| `GET /ai/agent/runs/{run_id}` | — | `RunOut` |
| `GET /ai/agent/admin/sessions?active=true` | — | `SessionOut[]` (all users) |
| `GET /ai/agent/admin/runs?user_id=&status=&limit=` | — | `RunOut[]` without steps |
| `GET /ai/agent/admin/runs/{run_id}` | — | `RunOut` with steps |
| `POST /ai/agent/admin/sessions/{session_id}/end` | — | `SessionOut` (its runs are cancelled) |
| `POST /ai/agent/admin/runs/{run_id}/cancel` | — | `RunOut` |
| `PUT /ai/agent/admin/blocks/{user_id}` | `{blocked: bool, reason?}` | `{user_id, blocked}` |
| `GET /ai/agent/admin/summary` | — | `{active_sessions, runs_today, cost_today_usd, failures_today, blocked_users}` |

```ts
interface AgentStatus {
  available: boolean            // the user may use the agent right now
  reason: string | null         // why not: "permission" | "feature" | "disabled" | "blocked" | "api_token" | null
  session_verified: boolean     // this tab's bot check passed (needs ?tab_id=)
  budget: { day_usd: number; day_limit_usd: number; run_limit_usd: number; max_actions: number }
  models: { router: string; planner: string; executor: string }   // model keys per role
  communication: "blocked" | "approval"
}
```

`GET /ai/agent/status?tab_id=…` fills `session_verified`.

### RunIn

```ts
interface RunIn {
  chat_id: string | null      // null: the server creates a chat (returned in RUN_STARTED)
  message: string             // 1..4000 chars
  tab_id: string
  model_key?: string | null   // the chat's picker; used for plain answers only
  page: PageState             // where the user is now
  app: AppManifest            // what this UI can do (built at runtime from the app's code)
  mode?: "app"                // "server" (Playwright, background) is admin-only and optional
}

interface PageState {
  path: string                // "/manage/tenders/new?step=basics"
  route_id: string | null     // "manage.tenders.new"
  title: string               // "New tender"
  forms: FormState[]          // forms registered on this page now
  actions: string[]           // press-able action ids on this page now
  data?: Record<string, unknown>  // page summary from read_view (e.g. search results: total + first items)
}

interface FormState {
  id: string                  // "tender_wizard"
  values: Record<string, unknown>
  errors: Record<string, string>
  dirty: boolean
  step?: string               // wizard step key, if any
}

interface AppManifest {
  app: string                 // "tenderhub"
  routes: RouteSpec[]         // only routes this user may open
  forms: FormSpec[]           // every agent-enabled form in the app
  actions: ActionSpec[]       // every press-able action in the app
}

interface RouteSpec {
  id: string                  // "tenders", "manage.tenders.new", "tenders.detail"
  path: string                // "/tenders", "/tenders/:id"
  title: string
  description?: string
  query?: Record<string, string>   // query parameters the page understands: name -> description
}

interface FormSpec {
  id: string
  title: string
  route_ids: string[]         // pages where the form appears
  fields: FieldSpec[]
  notes?: string              // e.g. "dates are ISO 8601 with +05:30; the wizard saves only after Save draft"
}

interface FieldSpec {
  name: string                // "estimated_value", "state_code"
  label: string
  type: "string" | "text" | "number" | "integer" | "boolean" | "date" | "datetime" | "enum" | "string[]" | "object[]"
  required?: boolean
  options?: { value: string; label: string }[]   // small enums inline
  options_source?: string     // data tool to look options up: "list_states", "list_domains"
  depends_on?: string         // "district" depends on "state_code"
  step?: string               // wizard step key
  description?: string
}

interface ActionSpec {
  id: string                  // "tender.save_draft"
  label: string               // "Save draft"
  route_ids: string[]
  description?: string
  args?: Record<string, string>   // name -> description
}
```

Risk is **never** taken from the client: the server's policy (`packs/tenderhub/policy.json`) gives each action id a
risk. An unknown id is `high`.

### ResumeIn

```ts
type ResumeIn =
  | { tab_id: string; interrupt_id: string; kind: "action_result"; result: ActionResult }
  | { tab_id: string; interrupt_id: string; kind: "approval"; decision: "approve" | "reject"; values?: Record<string, unknown> }
  | { tab_id: string; interrupt_id: string; kind: "answer"; text: string }
```

## 3. Bot check (ALTCHA)

1. The chat calls `GET /ai/agent/status?tab_id=` when it opens. If `session_verified` is false, it calls
   `GET /ai/agent/challenge`.
2. It solves the challenge in the background with `altcha-lib` `solveChallenge`. This is proof-of-work, so the
   person sees nothing.
3. It posts `{tab_id, proof}` to `/ai/agent/sessions`. The proof is base64 of
   `JSON.stringify({algorithm, challenge, number, salt, signature})`.

A verified session lasts 12 hours or until logout. Suspicious activity resets it, so the tab must solve again. Each
challenge can be used once.

## 4. Events (SSE)

Each event is `event: <TYPE>` plus `data: <json>`, and the JSON repeats `"type"`. The order for one stream:
`RUN_STARTED`, any number of the middle events, then exactly one of `RUN_FINISHED` or `RUN_ERROR`.

| type | data |
|---|---|
| `RUN_STARTED` | `{run_id, thread_id (chat id), message_id (assistant message), ticket, ticket_expires_in, resumed: bool}` |
| `STEP_STARTED` / `STEP_FINISHED` | `{step_name: "guard"\|"route"\|"plan"\|"execute"\|"verify"\|"report", label, status?: "ok"\|"failed"\|"skipped"}` |
| `REASONING_MESSAGE_CONTENT` | `{delta, source: "model"\|"agent"}`: thinking text, streamed |
| `TEXT_MESSAGE_START` / `TEXT_MESSAGE_CONTENT` / `TEXT_MESSAGE_END` | `{message_id, delta?}`: the visible answer |
| `STATE_SNAPSHOT` | `{plan: Plan\|null, cost: Cost}`: sent whenever the plan or a step status changes |
| `TOOL_CALL_START` | `{tool_call_id, tool_call_name, kind: "app"\|"data"\|"browser", step_id?, label}`: `browser` when Playwright carries it out (section 5.1) |
| `TOOL_CALL_ARGS` | `{tool_call_id, delta}`: JSON text of the arguments (secrets masked) |
| `TOOL_CALL_END` | `{tool_call_id}` |
| `TOOL_CALL_RESULT` | `{tool_call_id, ok, content, duration_ms}`: `content` is a short JSON or text summary |
| `CUSTOM` | `{name: "log", value: {level: "info"\|"check"\|"warning"\|"blocked", text, step_id?}}` |
| `CUSTOM` | `{name: "citations", value: {items: Citation[]}}`: plain answers only |
| `RUN_FINISHED` | `{run_id, outcome: "success"\|"interrupt"\|"failed"\|"cancelled"\|"blocked", interrupt?: Interrupt, message_id}` |
| `RUN_ERROR` | `{run_id?, code, message}` |

```ts
interface Plan {
  summary: string
  steps: PlanStep[]
}
interface PlanStep {
  id: string                  // "s1"
  action: "navigate" | "fill_form" | "press" | "read_view" | "highlight"
  label: string               // "Open New tender", "Fill 6 fields on Basics"
  reason: string              // one line: why
  risk: "low" | "high" | "blocked"
  status: "pending" | "running" | "done" | "failed" | "skipped" | "waiting"
  values?: { field: string; label: string; value: unknown; source: "you" | "tenderhub" | "calculated" | "memory" | "knowledge" }[]
}
interface Cost { usd: number; input_tokens: number; output_tokens: number; models: string[] }

type Interrupt =
  | { kind: "action"; id: string; name: AppActionName; args: Record<string, unknown>; step_id: string }
  | { kind: "approval"; id: string; step_id: string; title: string; summary: string; risk: "high"; values: PlanStep["values"] }
  | { kind: "question"; id: string; text: string }
```

When `outcome` is `"interrupt"`:
- **action:** the chat runs the app action at once and resumes with its result. The user does nothing. When
  Playwright drives the tab (section 5.1), runs don't pause for actions: the steps happen while the stream stays open.
- **approval:** the chat shows an approval card (Approve / Reject). It resumes when the user decides.
- **question:** the chat shows the question. The user's next message resumes the run (`kind: "answer"`) instead of
  starting a new one.

A run that ends `success`, `failed`, `cancelled` or `blocked` is over (`failed`: a step couldn't be completed; the answer
says why). Its assistant message is saved in the chat (section 7).

## 5. App actions (what the chat runs in the tab)

| name | args | result |
|---|---|---|
| `navigate` | `{route_id?: string, path?: string, params?: Record<string,string>, query?: Record<string,string\|string[]>, force?: bool}` | `{ok, path, route_id}` or `{ok:false, error: "unsaved_changes"\|"unknown_route"\|"not_allowed"}` |
| `fill_form` | `{form_id, values: Record<string, unknown>}` | `{ok, set: string[], errors: Record<string,string>, skipped: Record<string,string>}` or `{ok:false, error: "form_not_found"}` |
| `press` | `{action_id, args?}` | `{ok, path?, detail?}` or `{ok:false, error: "action_not_found"\|"failed", message}` |
| `read_view` | `{}` | `{ok:true}` |
| `highlight` | `{field?: string, text?: string}` | `{ok:true}` |

Every `ActionResult` also carries `page: PageState`, the page after the action.

Rules for the chat's executor:
- **navigate:** goes through the app's router (no reload). If a registered form on the current page is dirty and
  not autosaving, and `force` is not true, it returns `unsaved_changes`.
- **fill_form:** waits up to 8 s for the form to register, for example after a navigate. It sets values with
  validation, then returns the form's errors. Unknown fields go in `skipped`.
- **Never** registered: login, registration, password and invitation-acceptance pages.
- While a run is active, every API call from the tab carries `X-Agent-Run: <ticket>`, so the audit log records it.
  The chat clears the ticket when the run ends.

### 5.1 Browser executor (Playwright MCP)

With `UI_AGENT_EXECUTOR=playwright` (the default), the server carries out the same actions in the user's own tab
through Playwright MCP, attached to their Chrome by the Playwright Extension ([UI_AGENT_PLAYWRIGHT.md](UI_AGENT_PLAYWRIGHT.md)).
The tab doesn't run them itself, so there are no `action` interrupts. The plan step's `TOOL_CALL_START` has
`kind: "browser"`, and each Playwright action inside it is its own `TOOL_CALL_*` with `kind: "browser"` and
`tool_call_id` `<step call id>.<n>`. Results add `via: "playwright"`, and for `fill_form` `by_api: string[]` (fields
set through the form's API because Playwright couldn't reach the control), and for `press` `clicked: true` when a real
button was clicked.

The executor is chosen at the run's first action and logged. If Playwright isn't connected, or this tab isn't one the
extension shares, the run falls back to the `action` interrupts above. It also falls back mid-run if the tab is lost
before a step starts.

The page side is a hook a UI exposes to the browser executor:

```ts
window.__tenderhubAgent = {
  version: 1,
  tabId(): string                                   // matches RunIn.tab_id: how the executor finds the user's tab
  page(): PageState
  act(name, args): Promise<ActionResult>             // the in-page app action (navigate uses the app's router)
  groups(form_id, values)                            // fields grouped by wizard step, with the stepper button to click
  targets(form_id, values)                           // per field: control, a unique selector, what to type or click
  settle(form_id, values)                            // after Playwright: set, mismatched, errors, page
  armPress(action_id, args) / pressResult(ms) / disarm()  // a real click becomes the registered action
  driving(on)                                        // while on, the floating chat lets clicks through
}
```

Controls carry `data-agent-field` (and `data-agent-control`); options carry `data-agent-option`; buttons carry
`data-agent-action` (and `data-agent-key` for an argument such as the wizard step). The hook is installed only for
users who may use the agent.

## 6. Output and stored records

```ts
interface RunOut {
  id: string; chat_id: string; user_id: string; user_email: string; session_id: string | null; tab_id: string
  message: string; status: "running" | "waiting" | "success" | "failed" | "cancelled" | "blocked"
  plan: Plan | null; answer: string; cost: Cost; models: Record<string, string>
  error_code: string | null; started_at: string; finished_at: string | null
  message_id: string | null   // the assistant chat message of this run
  interrupt: Interrupt | null // what a waiting run waits for
  steps?: StepOut[]
}
interface StepOut {
  seq: number; kind: "thinking" | "plan" | "action" | "data" | "check" | "question" | "approval" | "answer" | "error" | "info"
  name: string; label: string; detail: Record<string, unknown>; ok: boolean | null; duration_ms: number | null; at: string
}
interface SessionOut {
  id: string; user_id: string; user_email: string; sid: string | null; tab_id: string
  verified_at: string | null; last_seen_at: string; ended_at: string | null; end_reason: string | null
  runs: number; cost_usd: number; user_agent: string | null; expires_at: string
}
```

## 7. Chat records

- An agent run writes two `ai.chat_messages`: the user's message, and one assistant message with the final answer.
- The assistant message's `tool_calls` holds one entry:
  `{"name": "ui_agent", "status": "finished"|"failed"|"cancelled", "summary": "...", "run_id": "..."}`.
- When it loads history, the chat fetches `GET /ai/agent/runs?chat_id=` and shows each run's activity under the
  message with that `run_id`.

## 8. Audit

- Services read `X-Agent-Run`, an HMAC-signed ticket bound to user, session and run.
- When the ticket is valid for the caller, the audit event carries `via: "ui_agent"` and `agent_run_id`.
- `GET /api/admin/audit` returns `via` and `agent_run_id` on each entry.
