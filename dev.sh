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
curl -s -o /dev/null http://127.0.0.1:11434/api/tags && ok "Ollama is running" || warn "Ollama is not running: AI chat has no fallback if OpenAI fails"
[[ -f backend/.env ]] && ok "backend/.env exists" || fail "backend/.env is missing (copy backend/.env.example)"
# Before touching dependencies, so a second ./dev.sh never reinstalls under a running stack.
for port in 9000 9001 9002 9003 9004 9005 9006 5173 8931; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then fail "Port $port is already in use"; fi
done
ok "Ports 9000–9006, 5173 and 8931 are free"
# Dependencies follow the lock files on every start, so a `git pull` that changes them can't leave stale packages.
(cd backend && uv sync --all-packages --frozen --quiet) || fail "uv sync failed in backend/"
ok "Python packages match backend/uv.lock"
# npm ci only when package-lock.json changed since the last install (a stamp in node_modules remembers it).
npm_sync() {
  local dir="$1" stamp="$1/node_modules/.tenderhub-lock" sum
  sum="$(shasum -a 256 "$dir/package-lock.json" | cut -d' ' -f1)"
  if [[ ! -f "$stamp" || "$(cat "$stamp")" != "$sum" ]]; then
    (cd "$dir" && npm ci --no-audit --no-fund) || fail "npm ci failed in $dir/"
    echo "$sum" > "$stamp"
  fi
  ok "npm packages match $dir/package-lock.json"
}
npm_sync frontend
# Playwright MCP for the UI agent (drives your own Chrome tab through the Playwright Extension).
npm_sync tools/playwright-mcp
[[ -f backend/.keys/jwt_private.pem ]] || (cd backend && .venv/bin/python scripts/gen_keys.py)
ok "JWT keys present"


createdb tenderhub 2>/dev/null || true
"$ROOT/scripts/migrate.sh"

echo
echo "Starting TenderHub → http://localhost:5173  (API gateway http://localhost:9000)"
echo "UI agent browser: Playwright MCP on :8931 (install the Playwright Extension in Chrome: see docs/UI_AGENT_PLAYWRIGHT.md)"
exec backend/.venv/bin/honcho -f "$ROOT/Procfile" -d "$ROOT" start
