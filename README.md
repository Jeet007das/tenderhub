# TenderHub

TenderHub is a tender management platform for India. It covers state-wise tenders across 22 domains, with search, dashboards and metrics,
bidding and evaluation, admin-controlled role-based access, an AI assistant with RAG (ChromaDB) and an
MCP server whose tools admins can extend without code.

- **Frontend:** React 19 + TypeScript, Vite, Tailwind v4, shadcn/ui.
- **Backend:** Python 3.14, FastAPI. Seven microservices behind one gateway, on PostgreSQL and Redis.
- **AI:** a LangGraph agent on OpenAI (GPT-6 Luna by default) with RAG over ChromaDB, embedded with OpenAI `text-embedding-3-small`.
  AWS Bedrock (Claude Sonnet 4.5, Mistral) is optional. Chat falls back to local Ollama automatically when the cloud call fails.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it fits together, [docs/API_CONTRACT.md](docs/API_CONTRACT.md)
for every endpoint, [docs/PLAN.md](docs/PLAN.md) for the build plan and [docs/MARKET_RESEARCH.md](docs/MARKET_RESEARCH.md)
for the research behind the features.

## Run it

Prerequisites (macOS, Homebrew):

| Tool | Check | Install |
|---|---|---|
| PostgreSQL 14+ | `pg_isready` | `brew install postgresql@17 && brew services start postgresql@17` |
| Redis 7+ | `redis-cli ping` | `brew install redis && brew services start redis` |
| uv + Python 3.14 | `uv --version` | `brew install uv` (uv fetches Python 3.14 itself) |
| Node 22+ | `node --version` | `brew install node` |
| Ollama (optional, for local AI) | `ollama list` | `brew install ollama`, then `ollama pull qwen3:14b` and `ollama pull nomic-embed-text` |

First run:

```bash
cp backend/.env.example backend/.env       # then fill in the values (see "Configuration")
./dev.sh
```

`./dev.sh` then does the following:
1. Installs or updates dependencies so they match the lock files: Python packages (`uv sync`, from `backend/uv.lock`),
   and `npm ci` in `frontend/` and `tools/playwright-mcp/` whenever their `package-lock.json` changed.
   It also creates the JWT key pair (`backend/.keys/`) if it is missing, and checks Postgres and Redis.
2. Creates the `tenderhub` database and runs every service's Alembic migrations.
3. Starts all nine processes with honcho:

| Process | URL |
|---|---|
| Web app | http://localhost:5173 |
| Gateway | http://localhost:9000 (`/api/*` and `/mcp`) |
| identity / tender / document / ai / notification / mcp | :9001 / :9002 / :9003 / :9004 / :9005 / :9006 |
| Playwright MCP for the UI agent (drives your Chrome tab through the Playwright Extension: [setup](docs/UI_AGENT_PLAYWRIGHT.md)) | :8931 |

Each service's OpenAPI docs are at `http://localhost:900X/docs`. Stop everything with Ctrl+C.

On first start each service seeds its own data:
- identity: the catalog, 277 organisations and the demo users;
- tender: about 1,800 fictional tenders and bids;
- ai: a knowledge base about the platform and Indian procurement rules, indexed into Chroma.

## Running on another machine (or after `git pull`)

Git carries the code, the migrations and the seed data. It does **not** carry these, so set them up on each machine:

| Not in git | What to do |
|---|---|
| `backend/.env` (API keys, `DATABASE_URL`, secrets) | Copy `backend/.env.example` and fill it in. Without `OPENAI_API_KEY` the chat falls back to Ollama, which answers differently and more slowly. |
| `tools/playwright-mcp/.env` (Playwright Extension token) | Each Chrome install has its own token: see [docs/UI_AGENT_PLAYWRIGHT.md](docs/UI_AGENT_PLAYWRIGHT.md). |
| `backend/.keys/` (JWT keys) | Created by `./dev.sh`. Each machine has its own, so sign in again. |
| `backend/data/` (uploaded files, Chroma index) | Rebuilt: the knowledge base is re-indexed on first start. Uploaded files stay on the machine that has them. |
| Database rows you added (imported tenders, chats, users, settings changed in Admin) | Live in your local Postgres. To copy them, use `pg_dump -Fc tenderhub > tenderhub.dump` and `pg_restore -d tenderhub tenderhub.dump`. Never commit a dump: it holds password hashes. |

After every `git pull`, just run `./dev.sh`: it syncs dependencies and runs new migrations.

Feature flags are seeded only into an empty database; an existing database keeps its own values.
If a feature (for example the **AI UI agent**) is missing on one machine, turn it on in **Admin → Features**.

## Accounts

**You (super admin).** Open http://localhost:5173/register and sign up with the address in `SUPER_ADMIN_EMAIL`
(`bishwajeet.b.das@gmail.com`). That address always becomes **super admin** on the platform organisation, even
when self sign-up is turned off. A verification link is emailed through Gmail; click it, then sign in.
If email is not working, run this instead:

```bash
cd backend && uv run python -m identity_service.cli create-superadmin --email bishwajeet.b.das@gmail.com --name "Bishwajeet Das"
```

**Demo accounts.** The password for all of them is `Tender@2026!`. The login page has a one-click picker in development.

| Email | Role | What to try |
|---|---|---|
| admin@demo.example | Administrator | Admin console: users, roles matrix, menus, features, MCP tools, AI settings, audit |
| officer@demo.example | Procurement officer (Maharashtra PWD) | Create a tender with the wizard, publish, answer clarifications, open bids, award |
| evaluator@demo.example | Evaluator (Maharashtra PWD) | Technical and financial evaluation |
| bidder@demo.example | Bidder (Sahyadri Infra) | Explore, watchlist, saved searches, submit a bid, AI bid-fit |
| bidder2@demo.example | Bidder (Deccan Engineering) | A second competing bid |
| auditor@demo.example | Auditor | Read-only access to everything, plus the audit log |
| viewer@demo.example | Viewer | Public tenders and the dashboard only |

**Adding admins.** Super admins invite other administrators under *Admin → Administrators*. Admins invite users
under *Admin → Users* and choose their roles; the invitee receives an email to set a password. Only a super admin
can create or remove admins, and nobody can grant a permission they don't hold themselves.

## Import real tenders (CSV)

The 1,800 tenders that come with the app are demo data (marked *Demo data*). To bring in real ones, open
*Tenders → Import tenders* (or *My tenders → Import CSV*), download the CSV template, and upload your file.
Every row is checked first; nothing is saved until you press *Import*.

- **Listings from other portals** (administrators). Export a tender list from CPPP (eprocure.gov.in), GeM or a state
  e-procurement portal, or fill in the template. The rows become searchable, alertable and watchable tenders marked
  *Imported · portal*; bidders use the *Open on portal* link to bid there. Importing the same file again updates the
  tenders, and changed dates or amounts are recorded as corrigenda, so watchers are told.
- **Your own tenders as drafts** (procurement officers). Load an NIT register; each row becomes a draft to complete
  in the wizard and publish.

Column names are matched loosely (CPPP headings such as *Tender Reference Number*, *Organisation Chain* and
*Tender Value in ₹* work as they are), and amounts and dates may be written the Indian way (`1.25 Cr`, `50 Lakh`,
`24-Dec-2026 03:00 PM`). Excel files must be saved as *CSV UTF-8* first. Limits: 5 MB and 2,000 rows a file.

## What admins control (live, no redeploy)

- **Roles and permissions.** There are 35 permissions in 10 groups. System roles can be edited; custom roles can be added.
- **Menus.** Admins can rename, re-icon, reorder (drag and drop), hide, or change the permission a menu needs.
  The sidebar of every signed-in user updates on their next page load.
- **Features.** 18 feature flags, such as AI chat, bidding, the Tool Builder and separation of duties.
  Each can be turned on or off, or limited to some roles. A disabled feature hides its menus, and its APIs answer `403 feature_disabled`.
- **Organisations.** These are buyers (state departments) and vendors (with GSTIN, MSE and startup status).
- **MCP tools.** Admins can define new tools for the AI agent and external MCP clients without writing code
  (see *MCP* below).

## Configuration (`backend/.env`)

| Key | Meaning |
|---|---|
| `DATABASE_URL`, `REDIS_URL` | Postgres (asyncpg URL) and Redis |
| `SUPER_ADMIN_EMAIL` | The address that becomes super admin on sign-up |
| `INTERNAL_SERVICE_TOKEN` | A shared secret for service-to-service `/internal` calls (random, 32+ chars) |
| `STORAGE_BACKEND` | `s3` or `local` (files in `backend/data/uploads`, served by signed URLs) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_BUCKET`, `S3_PREFIX` | S3 and Bedrock credentials |
| `LLM_PROVIDER` | `openai` (default), `bedrock`, or `ollama` (local only). A cloud provider falls back to Ollama per request, and is skipped for 5 min after an auth or quota error |
| `EMBEDDING_PROVIDER` | `openai` (default, `text-embedding-3-small`), `bedrock` (Titan v2) or `ollama` (`nomic-embed-text`). Probed at startup; falls back to Ollama. Each model has its own Chroma collections |
| `OPENAI_API_KEY` | Your OpenAI API key (needs credit on the account) |
| `OPENAI_CHAT_MODEL`, `OPENAI_EXTRA_MODELS` | The default chat model (`gpt-6-luna`) and the other models in the picker (`gpt-6.2-sol,gpt-6.3-astra`) |
| `OPENAI_REASONING_EFFORT`, `OPENAI_EMBEDDING_MODEL` | `low` for GPT-5 and later models; `text-embedding-3-small` |
| `TRANSCRIBE_PROVIDER`, `OPENAI_TRANSCRIBE_MODEL`, `TRANSCRIBE_LANGUAGES` | Voice questions: `openai` (default) or `off`; `gpt-transcribe`; expected languages `en,hi` |
| `OPENAI_ENABLED`, `BEDROCK_ENABLED` | Also offer that provider's models in the picker when it isn't `LLM_PROVIDER` |
| `BEDROCK_MODEL_CLAUDE_SONNET_4_5`, `BEDROCK_MODEL_MISTRAL_LARGE`, `BEDROCK_MODEL_MISTRAL_7B`, `BEDROCK_EMBEDDING_MODEL` | Bedrock model or inference-profile ids from the Bedrock console; a blank one is not offered |
| `OLLAMA_BASE_URL`, `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBEDDING_MODEL` | The local model fallback |
| `EMAIL_MODE` | `smtp` (real mail) or `console` (written to the mail log only) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `EMAIL_FROM` | Gmail SMTP with an app password |

**OpenAI (the default):**
1. Put `OPENAI_API_KEY=...` in `backend/.env`, and make sure `.env` doesn't set `LLM_PROVIDER` or `EMBEDDING_PROVIDER` to something else.
2. Restart. On the first start the `ai` service embeds every tender, upload and help article with `text-embedding-3-small`
   (a few cents for the demo data) into its own Chroma collections; the Ollama and Titan indexes stay on disk.
3. Chat answers with GPT-6 Luna. An admin can make GPT-6.2 Sol or GPT-6.3 Astra the default under *Admin → AI settings*.

OpenAI shut down `gpt-3.5-turbo`, `gpt-4` and `gpt-4-turbo` on 23 Oct 2026, so they can't be used. `gpt-4o` and `gpt-4.1`
shut down on 14 Jan 2027; OpenAI names GPT-6 Luna as their replacement. Any model id your key can use can be added to
`OPENAI_EXTRA_MODELS`. Chat uses OpenAI's Responses API with `store: false`.

**Chat memory:**
- *Within a chat* the assistant sees the latest 12–20 messages word for word. Once a chat gets longer, the older
  messages are folded into a short running summary of that chat (written in the background after an answer, so
  replies don't wait), and the assistant reads that summary first. Long chats keep their context.
- *Across chats* the assistant remembers lasting facts and preferences you mention about yourself or your
  organisation, for example "We are an MSE bidding on road works in Maharashtra". Only messages that talk about
  you ("I", "we", "our", "remember", "forget") are checked. Every new chat starts with them, so answers are tailored
  without repeating yourself.
- *You stay in control:* **Memory** (the brain icon in the assistant) lists everything remembered, with what came
  from a chat and what you added. Edit or delete any item, add your own, turn memory off, or forget everything. Each
  user only sees their own. Passwords, keys, PAN, Aadhaar, GSTIN, bank details, phone numbers and email addresses are
  never saved. At most 50 items: when full, the oldest learned ones make room; yours are never removed automatically.
- Deleting a chat does not delete what was learned from it; delete those under Memory.
- Memories and summaries are never written to the logs. `MEMORY_ENABLED=false` turns memory off for everyone.

**Voice questions:** the microphone in the chat box records a question (up to 60 seconds), OpenAI `gpt-transcribe`
turns it into text (about $0.0045 a minute), and the words appear in the message box to check before sending. English,
Hindi and a mix of both work. The recording and its text are neither stored nor logged. The browser asks for microphone
access once; it works on `localhost` and on HTTPS sites. `whisper-1` and the `gpt-4o` transcribe models shut down on
26 Feb 2027, so they aren't used.

**To switch to AWS:**
1. Put a valid IAM key in `.env`. It needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on `arn:aws:s3:::<bucket>/tender-app/*`, plus `bedrock:InvokeModel*`.
2. Set `STORAGE_BACKEND=s3`, `LLM_PROVIDER=bedrock` and `EMBEDDING_PROVIDER=bedrock`.
3. Restart.
4. Chat switches to Bedrock by itself within 5 minutes of a valid key, without a restart.
   Embeddings are chosen at startup, so after a restart (or *Knowledge base → Re-index*) Titan builds its own index next to the Ollama one.

## MCP: use TenderHub tools from Claude Desktop or Claude Code

The MCP server (Streamable HTTP) lives at `http://localhost:9000/mcp`. It exposes built-in tools such as search tenders, get a tender,
metrics, the deadline calendar, my bids and knowledge-base search, plus any tools an admin defines in the Tool Builder.
Every call runs with the caller's own permissions.

1. Sign in, open **Developer**, and create a personal access token (`th_pat_…`).
2. Add the server:
   ```bash
   claude mcp add --transport http tenderhub http://localhost:9000/mcp --header "Authorization: Bearer th_pat_..."
   ```
   In Claude Desktop, add the same URL and header under Settings → Connectors.

## Tests

```bash
cd backend
for s in libs/common services/*; do (cd $s && ../../.venv/bin/pytest -q); done   # one service at a time
.venv/bin/ruff check . && .venv/bin/mypy libs services
cd ../frontend
npm run typecheck && npm run lint && npm test && npm run build
npm run e2e            # Playwright; needs ./dev.sh running
```

Backend tests use the `tenderhub_test` database, Redis DB 15 (or fakeredis), a fake LLM and console email.
They never send real mail or call AWS.

## Security notes

- `backend/.env` and `backend/.keys/` are gitignored. Never commit them.
- The AWS key and Gmail app password used during development were shared in a chat. **Rotate both.**
  The AWS key was also rejected by AWS (`InvalidClientTokenId`), so files stay on local storage.
- An OpenAI API key was also shared in a chat. Rotate it at https://platform.openai.com/api-keys when convenient.
- Passwords are hashed with Argon2id; sign-in locks the account after repeated failures; refresh tokens rotate with reuse detection;
  every admin action is in the audit log.
