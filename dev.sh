#!/usr/bin/env bash
# Start the whole TenderHub stack locally: checks prerequisites, migrates, then runs every
# service plus the web app with honcho (Ctrl+C stops everything).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

ok()   { printf "  \033[32m✓\033[0m %s\n" "$1"; }
warn() { printf "  \033[33m!\033[0m %s\n" "$1"; }
fail() { printf "  \033[31m✗\033[0m %s\n" "$1"; exit 1; }

echo "Checking prerequisites…"
pg_isready -q && ok "PostgreSQL is accepting connections" || fail "PostgreSQL is not running (brew services start postgresql@17)"
redis-cli ping >/dev/null 2>&1 && ok "Redis is running" || fail "Redis is not running (brew services start redis)"
curl -s -o /dev/null http://127.0.0.1:11434/api/tags && ok "Ollama is running" || warn "Ollama is not running: AI chat has no fallback if Bedrock fails"
[[ -f backend/.env ]] && ok "backend/.env exists" || fail "backend/.env is missing (copy backend/.env.example)"
[[ -f backend/.keys/jwt_private.pem ]] || (cd backend && .venv/bin/python scripts/gen_keys.py)
ok "JWT keys present"
[[ -d backend/.venv ]] || (cd backend && uv sync --all-packages)
[[ -d frontend/node_modules ]] || (cd frontend && npm ci)
# Playwright MCP for the UI agent (drives your own Chrome tab through the Playwright Extension).
[[ -d tools/playwright-mcp/node_modules ]] || (cd tools/playwright-mcp && npm ci --no-audit --no-fund)

for port in 9000 9001 9002 9003 9004 9005 9006 5173 8931; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then fail "Port $port is already in use"; fi
done
ok "Ports 9000–9006, 5173 and 8931 are free"

createdb tenderhub 2>/dev/null || true
"$ROOT/scripts/migrate.sh"

echo
echo "Starting TenderHub → http://localhost:5173  (API gateway http://localhost:9000)"
echo "UI agent browser: Playwright MCP on :8931 (install the Playwright Extension in Chrome: see docs/UI_AGENT_PLAYWRIGHT.md)"
exec backend/.venv/bin/honcho -f "$ROOT/Procfile" -d "$ROOT" start
