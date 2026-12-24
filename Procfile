identity: cd backend && exec .venv/bin/uvicorn identity_service.main:app --host 127.0.0.1 --port 9001
tender: cd backend && exec .venv/bin/uvicorn tender_service.main:app --host 127.0.0.1 --port 9002
document: cd backend && exec .venv/bin/uvicorn document_service.main:app --host 127.0.0.1 --port 9003
ai: cd backend && exec .venv/bin/uvicorn ai_service.main:app --host 127.0.0.1 --port 9004
notification: cd backend && exec .venv/bin/uvicorn notification_service.main:app --host 127.0.0.1 --port 9005
mcp: cd backend && exec .venv/bin/uvicorn mcp_service.main:app --host 127.0.0.1 --port 9006
gateway: cd backend && exec .venv/bin/uvicorn gateway_service.main:app --host 127.0.0.1 --port 9000
web: cd frontend && exec npm run dev -- --host 127.0.0.1
playwright: cd tools/playwright-mcp && exec node --env-file-if-exists=.env node_modules/@playwright/mcp/cli.js --extension --port 8931 --host 127.0.0.1 --session-name "TenderHub agent" --snapshot-mode none --image-responses omit
