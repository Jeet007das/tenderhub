#!/usr/bin/env bash
# Apply every service's Alembic migrations to the database in backend/.env (or $DATABASE_URL).
set -euo pipefail
cd "$(dirname "$0")/../backend"
for svc in identity tender document notification ai mcp; do
  if [[ -f "services/$svc/alembic.ini" ]]; then
    echo "→ migrating $svc"
    (cd "services/$svc" && ../../.venv/bin/alembic -c alembic.ini upgrade head)
  fi
done
echo "✓ migrations applied"
