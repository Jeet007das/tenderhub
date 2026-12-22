# TenderHub

TenderHub is a tender management platform for India. It covers state-wise tenders across 22 domains, with search, dashboards and metrics,
bidding and evaluation, admin-controlled role-based access, an AI assistant with RAG (ChromaDB) and an
MCP server whose tools admins can extend without code.

- **Frontend:** React 19 + TypeScript, Vite, Tailwind v4, shadcn/ui.
- **Backend:** Python 3.14, FastAPI. Seven microservices behind one gateway, on PostgreSQL and Redis.
- **AI:** a LangGraph agent on AWS Bedrock (Claude Sonnet 4.5, Mistral) by default. It falls back to local Ollama automatically when Bedrock fails.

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
cd backend
uv sync --all-packages --python 3.14       # all services + dev tools into backend/.venv
cp .env.example .env                       # then fill in the values (see "Configuration")
uv run python scripts/gen_keys.py          # RSA key pair for JWT signing (backend/.keys/, gitignored)
cd ../frontend && npm install && cd ..
./dev.sh
```

`./dev.sh` then does the following:
1. Checks Postgres, Redis and the keys.
2. Creates the `tenderhub` database and runs every service's Alembic migrations.
3. Starts all eight processes with honcho:

| Process | URL |
|---|---|
| Web app | http://localhost:5173 |
| Gateway | http://localhost:9000 (`/api/*` and `/mcp`) |
| identity / tender / document / ai / notification / mcp | :9001 / :9002 / :9003 / :9004 / :9005 / :9006 |

Each service's OpenAPI docs are at `http://localhost:900X/docs`. Stop everything with Ctrl+C.

On first start each service seeds its own data:
- identity: the catalog, 277 organisations and the demo users;
- tender: about 1,800 fictional tenders and bids;
- ai: a knowledge base about the platform and Indian procurement rules, indexed into Chroma.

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
| `LLM_PROVIDER` | `bedrock` (default; falls back to Ollama per request, and skips Bedrock for 5 min after an auth error) or `ollama` (local only) |
| `EMBEDDING_PROVIDER` | `bedrock` (Titan v2; probed at startup, falls back to `nomic-embed-text`) or `ollama`. Each model has its own Chroma collections |
| `BEDROCK_MODEL_CLAUDE_SONNET_4_5`, `BEDROCK_MODEL_MISTRAL_LARGE`, `BEDROCK_MODEL_MISTRAL_7B`, `BEDROCK_EMBEDDING_MODEL` | Bedrock model or inference-profile ids from the Bedrock console; a blank one is not offered |
| `OLLAMA_BASE_URL`, `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBEDDING_MODEL` | The local model fallback |
| `EMAIL_MODE` | `smtp` (real mail) or `console` (written to the mail log only) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `EMAIL_FROM` | Gmail SMTP with an app password |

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
  The AWS key was also rejected by AWS (`InvalidClientTokenId`), so the app currently runs on local storage and Ollama.
- Passwords are hashed with Argon2id; sign-in locks the account after repeated failures; refresh tokens rotate with reuse detection;
  every admin action is in the audit log.
