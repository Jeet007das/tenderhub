# TenderHub API contract (v1)

This is the binding contract between the React frontend and the seven backend services. Every service
implements exactly these paths and shapes; the frontend codes against them. If you must deviate, record
the deviation in the "Deviations" section at the end. Do not change it silently.

## 1. Conventions

- The browser calls everything through the gateway at `http://localhost:9000`. In dev, the Vite server
  on `:5173` proxies `/api` and `/mcp` to the gateway, so the frontend uses relative URLs (`/api/...`).
- **The gateway strips `/api`**, so a service serves `GET /tenders/search` for the public path
  `GET /api/tenders/search`. `/mcp` is forwarded unchanged.
- `/internal/*` routes exist only between services. They need the `X-Internal-Token` header, and the
  gateway never forwards them.
- JSON keys are snake_case. IDs are UUID strings. Timestamps are ISO-8601 UTC (`2026-12-22T10:00:00Z`).
  Money is in INR as JSON numbers.
- Pagination uses `?page=1&page_size=20` (max 100) and returns
  `{"items": [...], "total": 0, "page": 1, "page_size": 20}`.
- Errors always use this shape, with codes listed below:
  `{"error": {"code": "not_found", "message": "Human sentence.", "details": null, "request_id": "..."}}`
  - `unauthorized`, `invalid_token`, `token_expired` (401)
  - `forbidden`, `feature_disabled` (403)
  - `not_found` (404)
  - `conflict` (409)
  - `validation_error` (422; `details` = `[{loc, msg, type}]`)
  - `publish_validation` (422; `details` = `[{field, message}]`)
  - `rate_limited`, `account_locked` (429)
  - `upstream_unavailable` (502)
- Auth:
  - Send `Authorization: Bearer <access_token>`. Access tokens are RS256 JWTs that live 15 minutes;
    their claims are listed in `tenderhub_common.security.Principal.claims()`.
  - The refresh token is an opaque, rotating, httpOnly cookie named `th_refresh` with `Path=/api/auth`
    and `SameSite=Strict`. It is `Secure` in prod and lives 14 days.
  - Reusing a rotated refresh token revokes its whole family.
- Feature flags: a route behind a feature answers `403 feature_disabled` when an admin turns the
  feature off. Services check this with `require_feature(key)` from `tenderhub_common.features`.
- Permissions, roles, features and menus are defined in `backend/libs/common/tenderhub_common/catalog.py`.

## 2. Ports and routing

| Service | Port | Package | Schema | Owns |
|---|---|---|---|---|
| gateway | 9000 | gateway_service | (none) | routing, CORS, rate limits, JWT pre-check, `/api/system/health` |
| identity | 9001 | identity_service | identity | users, orgs, auth, roles, permissions, menus, features, invitations, API tokens |
| tender | 9002 | tender_service | tender | tenders, BOQ, corrigenda, clarifications, bids, evaluation, awards, watchlist, saved searches, metrics, calendar |
| document | 9003 | document_service | document | file uploads (S3 or local), access checks, signed URLs |
| ai | 9004 | ai_service | ai | chat sessions (LangGraph + RAG on Chroma), insights, smart search, knowledge base, AI settings and usage |
| notification | 9005 | notification_service | notify | in-app notifications, email (Gmail SMTP or console), alerts, reminders, audit log store |
| mcp | 9006 | mcp_service | mcp | MCP server (`/mcp`) plus the Tool Builder REST API |

Gateway prefix table (longest match wins):
- **identity:** `/api/auth`, `/api/me`, `/api/invitations`, `/api/public`, `/api/organizations`, `/api/tokens`,
  `/api/admin/users`, `/api/admin/admins`, `/api/admin/roles`, `/api/admin/permissions`, `/api/admin/menus`,
  `/api/admin/features`, `/api/admin/organizations`
- **tender:** `/api/meta`, `/api/tenders`, `/api/bids`, `/api/clarifications`, `/api/metrics`, `/api/watchlist`,
  `/api/saved-searches`, `/api/calendar`, `/api/recommendations`
- **document:** `/api/documents`
- **ai:** `/api/ai`
- **notification:** `/api/notifications`, `/api/admin/audit`, `/api/admin/mail-log`
- **mcp:** `/api/mcp-tools`, and `/mcp` (forwarded as `/mcp`)
- **gateway itself:** `/api/system/health` returns `{services: [{name, url, status: "up"|"down", latency_ms, checks}]}`
  and needs `admin.system.view`.

Gateway rate limits (Redis fixed window; over the limit → `429 rate_limited` with `Retry-After`):
- `POST /api/auth/login|register|forgot-password|resend-verification`: 10 per minute per IP.
- `POST /api/ai/chat/...`: 30 per minute per user.
- Everything else: 600 per minute per user (or per IP when anonymous).

## 3. Events (Redis Stream `tenderhub:events`, via `tenderhub_common.events.EventBus`)

| type | producer | payload |
|---|---|---|
| user.registered | identity | user_id, email, full_name, verify_url |
| user.invited | identity | user_id, email, full_name, invite_url, invited_by_name, role_names, organization_name |
| user.password_reset_requested | identity | user_id, email, full_name, reset_url |
| user.verified | identity | user_id, email |
| tender.published | tender | tender_id, reference_no, title, state_code, domain_key, buyer_org_id, estimated_value, bid_submission_end |
| tender.corrigendum_issued | tender | tender_id, reference_no, title, corrigendum_no, summary |
| tender.closed | tender | tender_id, reference_no, title, buyer_org_id |
| tender.awarded | tender | tender_id, reference_no, title, bid_id, vendor_org_id, amount |
| tender.cancelled | tender | tender_id, reference_no, title, reason |
| tender.updated | tender | tender_id (any change the AI index should pick up) |
| bid.submitted | tender | bid_id, tender_id, reference_no, title, vendor_org_id, vendor_org_name, buyer_org_id, submitted_by |
| bid.withdrawn | tender | bid_id, tender_id, vendor_org_id, buyer_org_id |
| bid.evaluated | tender | bid_id, tender_id, vendor_org_id, qualified |
| clarification.asked | tender | clarification_id, tender_id, reference_no, buyer_org_id |
| clarification.answered | tender | clarification_id, tender_id, reference_no, asked_by_user_id, is_public |
| document.uploaded | document | document_id, kind, filename, content_type, size, owner_user_id, owner_org_id, visibility, linked_entity_type, linked_entity_id |
| document.deleted | document | document_id, kind |
| audit.recorded | all | see `tenderhub_common.audit.record_audit` |

Consumer groups:
- `notification` consumes `user.*`, `tender.*`, `bid.*`, `clarification.*` and `audit.recorded`.
- `ai` consumes `tender.*` and `document.*`.

## 4. Identity (`/api/...` → identity :9001)

**Me** (the shape returned by `GET /api/me` and inside login responses):
```json
{"id": "uuid", "email": "a@b.c", "full_name": "...", "phone": null, "designation": null,
 "avatar_document_id": null, "status": "active", "email_verified": true,
 "organization": {"id": "uuid", "name": "...", "type": "platform|buyer|vendor", "state_code": "MH", "is_demo": false},
 "roles": [{"key": "bidder", "name": "Bidder"}],
 "permissions": ["tender.view", "..."],
 "features": {"ai_chat": true, "bidding": true},
 "is_super_admin": false, "created_at": "...", "last_login_at": "..."}
```
**LoginResponse** = `{"access_token": "...", "token_type": "bearer", "expires_in": 900, "user": Me}` (sets cookie `th_refresh`).

| Method & path | Auth | Body → Response |
|---|---|---|
| GET /api/public/config | none | → `{app_name, self_registration, email_verification_required}` |
| POST /api/auth/register | none, feature self_registration | `{email, password, full_name, organization_name, gstin?, state_code?, phone?}` → 201 `{message, verification_required}`. Creates a vendor org and a `bidder` user with status `pending_verification`. If the email equals `SUPER_ADMIN_EMAIL`, the user joins the platform org as `super_admin` and `organization_name` is ignored. |
| POST /api/auth/verify-email | none | `{token}` → `{message}` |
| POST /api/auth/resend-verification | none | `{email}` → 202 `{message}` (always 202) |
| POST /api/auth/login | none | `{email, password}` → LoginResponse. Unverified → 403 `email_not_verified`. Suspended → 403 `account_suspended`. 5 failures → 429 `account_locked` for 15 min. |
| POST /api/auth/refresh | cookie | → LoginResponse (rotates the cookie) |
| POST /api/auth/logout | cookie | → 204 (revokes the refresh token and clears the cookie) |
| POST /api/auth/forgot-password | none | `{email}` → 202 (always) |
| POST /api/auth/reset-password | none | `{token, password}` → `{message}` (revokes all sessions) |
| GET /api/invitations/{token} | none | → `{email, full_name, organization_name, role_names, expires_at}` |
| POST /api/invitations/{token}/accept | none | `{full_name, password}` → LoginResponse |
| GET /api/me | user | → Me |
| PATCH /api/me | user | `{full_name?, phone?, designation?, avatar_document_id?}` → Me |
| POST /api/me/change-password | user | `{current_password, new_password}` → `{message}` |
| GET /api/me/navigation | user | → `{groups: [{key, label, items: [{key, label, icon, path}]}]}` (see the menu rules below) |
| GET /api/me/sessions | user | → `[{id, user_agent, ip, created_at, last_used_at, current}]` |
| DELETE /api/me/sessions/{id} | user | → 204 |
| GET /api/me/organization | user | → Organization |
| PATCH /api/me/organization | `bid.submit` or `tender.create` | `{name?, city?, address?, gstin?, pan?, domains?, states_served?, turnover_cr?, msme?, startup?, udyam_number?}` → Organization |
| GET /api/tokens | `mcp.use`, feature mcp_access | → `[{id, name, prefix, created_at, last_used_at, expires_at}]` |
| POST /api/tokens | same | `{name, expires_in_days: 30\|90\|365}` → `{id, name, prefix, created_at, expires_at, token}`. The token (`th_pat_...`) is shown only once. |
| DELETE /api/tokens/{id} | same | → 204 |
| GET /api/organizations/lookup?q=&type= | `admin.users.manage` | → `[{id, name, type, state_code}]` (max 20) |
| GET /api/admin/users?q=&role=&status=&org_id=&page= | `admin.users.view` | → Page[AdminUser] |
| POST /api/admin/users/invite | `admin.users.manage` | `{email, full_name?, role_keys, organization_id}` → AdminUser (status `invited`) |
| GET /api/admin/users/{id} | `admin.users.view` | → AdminUser |
| PATCH /api/admin/users/{id} | `admin.users.manage` | `{full_name?, status?: active\|suspended, role_keys?, organization_id?}` → AdminUser |
| POST /api/admin/users/{id}/resend-invite | `admin.users.manage` | → `{message}` |
| POST /api/admin/users/{id}/send-password-reset | `admin.users.manage` | → `{message}` |
| GET /api/admin/admins | `admin.admins.manage` | → `[AdminUser]` (users holding admin or super_admin) |
| POST /api/admin/admins/invite | `admin.admins.manage` | `{email, full_name?, role_key: "admin"\|"super_admin"}` → AdminUser (joins the platform org) |
| POST /api/admin/admins/{id}/promote | `admin.admins.manage` | `{role_key}` → AdminUser (makes an existing user an admin) |
| DELETE /api/admin/admins/{id} | `admin.admins.manage` | → AdminUser (admin roles removed; `viewer` added if no roles remain) |
| GET /api/admin/roles | `admin.roles.manage` | → `[{id, key, name, description, level, is_system, permissions: [codes], user_count}]` |
| POST /api/admin/roles | `admin.roles.manage` | `{key, name, description, level?, permissions}` → Role |
| PATCH /api/admin/roles/{key} | `admin.roles.manage` | `{name?, description?, permissions?}` → Role |
| DELETE /api/admin/roles/{key} | `admin.roles.manage` | → 204 (custom roles with no users only) |
| GET /api/admin/permissions | `admin.roles.manage` | → `[{module, permissions: [{code, description}]}]` |
| GET /api/admin/menus | `admin.menus.manage` | → `{groups: [{key, label}], items: [MenuItem]}` |
| PATCH /api/admin/menus/{key} | `admin.menus.manage` | `{label?, icon?, group?, sort_order?, is_visible?, role_keys?}` → MenuItem |
| PUT /api/admin/menus/order | `admin.menus.manage` | `{items: [{key, group, sort_order}]}` → `{items: [MenuItem]}` |
| POST /api/admin/menus/reset | `admin.menus.manage` | → `{items: [MenuItem]}` (restores catalog defaults) |
| GET /api/admin/features | `admin.features.manage` | → `[{key, name, description, module, enabled, role_keys, updated_at, updated_by_email}]` |
| PATCH /api/admin/features/{key} | `admin.features.manage` | `{enabled?, role_keys?}` → Feature (mirrored to Redis immediately) |
| GET /api/admin/organizations?q=&type=&state_code=&page= | `admin.orgs.manage` | → Page[Organization] |
| POST /api/admin/organizations | `admin.orgs.manage` | Organization fields → Organization |
| PATCH /api/admin/organizations/{id} | `admin.orgs.manage` | Organization fields → Organization |

Shapes used in the table above:
- **AdminUser** = `{id, email, full_name, status: invited|pending_verification|active|suspended, roles: [{key, name}], organization: {id, name, type} | null, designation, avatar_document_id, last_login_at, created_at}`.
- **Organization** = `{id, name, type, state_code, city, address, gstin, pan, udyam_number, domains: [domain keys], states_served: [state codes], turnover_cr, msme, startup, is_demo, member_count, created_at}`.
- **MenuItem** = `{key, label, icon, path, group, sort_order, permission, feature, is_visible, role_keys: [], is_lockout_protected}`.

Role-escalation rules (enforced in identity):
- A caller can assign or edit only roles whose `level` is below their own highest level. A super admin can assign anything.
- A caller cannot grant a permission they don't hold.
- `super_admin` is immutable.
- The last active super admin can't be suspended or demoted, and nobody can demote or suspend themselves.

Menu visibility for `/api/me/navigation`: an item shows when all of these hold:
- `is_visible` is true;
- the user holds the item's permission (or it has none);
- the item's feature allows the user's roles (or it has none);
- `role_keys` is empty or overlaps the user's roles.

A super admin always sees the `LOCKOUT_PROTECTED_MENUS`.

Internal identity routes:
- `GET /internal/users/{id}` → `{id, email, full_name, status, organization_id, role_keys}`
- `POST /internal/users/batch {ids}` → `[{id, email, full_name, status}]`
- `GET /internal/organizations/{id}` → Organization
- `GET /internal/organizations/{id}/members?permission=` → `[{id, email, full_name}]`
- `POST /internal/tokens/exchange {token}` → `{access_token, expires_in, user_id}` (a 5-minute JWT with `via="api_token"`; 401 if the token is invalid)
- `GET /internal/features` → `{key: {enabled, roles}}`

Startup:
1. Seed the catalog (insert what's missing; never overwrite admin edits).
2. Mirror features to Redis.
3. If `SEED_DEMO=true` (the dev default): upsert demo orgs and users from `tenderhub_common.demo` with `is_demo=true`.

## 5. Tender (`/api/...` → tender :9002)

**TenderCard**: `{id, reference_no, title, summary, buyer_org_id, buyer_org_name, state_code, state_name, district, domain_key, domain_name, category, procurement_category, tender_type, estimated_value, emd_amount, emd_exempt_allowed, published_at, bid_submission_end, status, days_left, is_watched, tags, bid_count, is_demo, source, source_portal, source_url}`.
`source` is `manual` or `import`. An imported **listing** (a tender published on another portal) has `buyer_org_id: null`:
it can be searched, watched and alerted on, but bids and clarifications answer 409 `external_tender`.

**TenderDetail** is TenderCard plus the groups below. TenderInput (POST/PATCH) uses the same field names, minus the read-only ones.
- **Description and authority:** `description`, `department`, `inviting_authority_name`, `inviting_authority_address`, `city`, `pincode`.
- **Contract type:**
  - `form_of_contract`: item_rate|lump_sum|percentage|supply|service|turnkey|epc
  - `covers`: 1|2|3, with `cover_details: [{no, name, doc_types}]`
  - `evaluation_method`: l1|qcbs|lcs, with `tech_weight`, `fin_weight` and `min_tech_score`
  - `reverse_auction`
- **Fees, EMD and security:**
  - Tender fee: `tender_fee`, `tender_fee_exempt_allowed`.
  - EMD: `emd_type` (fixed|percentage), `emd_percentage`, `bid_securing_declaration`.
  - Other terms: `performance_security_pct`, `bid_validity_days`, `period_of_work_days`.
- **Preferences and eligibility:**
  - Preferences: `mse_preference`, `mii_class_required` (none|class_1|class_2), `startup_relaxation`.
  - Thresholds: `min_turnover_cr`, `min_experience_years`, `similar_work_value_cr`.
  - Criteria: `eligibility: [{id, type: financial|technical|legal|other, description, mandatory}]`.
- **Critical dates:**
  - Document download: `doc_download_start`, `doc_download_end`.
  - Clarifications: `clarification_start`, `clarification_end`.
  - Bid submission: `bid_submission_start`, `bid_submission_end`.
  - Opening and pre-bid: `bid_opening_at`, `prebid_meeting_at`, `prebid_meeting_place`, `bid_opening_place`.
- **Contact:** `contact_name`, `contact_email`, `contact_phone`.
- **BOQ:** `boq: [{line_no, item_code, description, unit, quantity, estimated_rate, gst_pct, amount}]`.
- **Read-only:**
  - Documents: `documents: [{document_id, kind: nit|boq|drawing|specification|corrigendum|other, title, filename, size}]`.
  - Corrigenda: `corrigenda: [{id, number, summary, changes: [{field, label, old, new}], issued_at, issued_by_name}]`.
  - Award: `award: {bid_id, vendor_org_id, vendor_org_name, amount, awarded_at, remarks} | null`.
  - Counts: `counts: {bids, clarifications, watchers, views}`.
  - Viewer context: `viewer: {is_watched, my_bid: {id, status} | null, can_edit, can_publish, can_bid, can_evaluate}`.
  - Record fields: `created_by`, `created_by_name`, `created_at`, `updated_at`, `version`, `financial_opened`.

Statuses:
- **Tender:** draft → published → closed (set automatically after `bid_submission_end`) → under_evaluation → awarded. A tender can also become cancelled.
- **Bid:** draft → submitted → (withdrawn) → technically_qualified | disqualified → awarded | not_awarded.

| Method & path | Auth | Notes |
|---|---|---|
| GET /api/meta/states | user | `[{code, name, kind, region, tile_x, tile_y, capital, districts: [..]}]` |
| GET /api/meta/domains | user | `[{key, name, icon, categories: [..]}]` |
| GET /api/meta/enums | user | `{tender_types, procurement_categories, forms_of_contract, evaluation_methods, tender_statuses, bid_statuses, emd_modes, mii_classes, document_kinds}`, each `[{value, label}]` |
| GET /api/tenders/search | `tender.view` | Query: `q, states, districts, domains, categories, tender_types, procurement_categories, statuses (default "published"), min_value, max_value, closing_from, closing_to, emd_exempt, mse_preference, org_id, sort=relevance\|deadline\|value_desc\|value_asc\|newest, page, page_size`; list values are comma-separated. → `{items: [TenderCard], total, page, page_size, facets: {states, domains, statuses, tender_types, procurement_categories}}`, where each facet is `[{key, label, count}]` |
| GET /api/tenders/suggest?q= | `tender.view` | `[{id, reference_no, title, state_code}]` (≤ 8; trigram plus prefix match) |
| GET /api/tenders/export.csv | `tender.export` | Same filters as search; returns text/csv (≤ 5000 rows) |
| GET /api/tenders/mine?status=&q=&page= | `tender.create` or `bid.view_received` or `bid.evaluate` | Page[TenderCard] for the caller's org, drafts included |
| GET /api/tenders/evaluation-queue | `bid.evaluate` or `bid.award` | Caller org's tenders in closed or under_evaluation, with bid counts |
| POST /api/tenders | `tender.create` | TenderInput → TenderDetail (draft; buyer org = caller's org) |
| GET /api/tenders/{id} | `tender.view` | TenderDetail. Drafts are visible only to the owning org or `tender.manage_all`. Increments views. |
| PATCH /api/tenders/{id} | `tender.create` | Drafts only (published tenders change through corrigenda) |
| DELETE /api/tenders/{id} | `tender.delete` | Drafts only → 204 |
| POST /api/tenders/{id}/publish | `tender.publish` | GFR checks; fails with 422 `publish_validation`. Returns `{tender: TenderDetail, warnings: [{field, message}]}`. Checks: required fields; open/limited ≥ 21 days and global ≥ 28 days from publish to `bid_submission_end`; `bid_opening_at` ≥ `bid_submission_end`; pre-bid meeting before submission end; QCBS weights sum to 100 with tech ≤ 80 and covers ≥ 2. EMD outside 2–5% of value is only a warning. When feature `separation_of_duties` is on, the publisher must not be `created_by`. |
| POST /api/tenders/{id}/corrigenda | `tender.publish` | `{summary, changes: {field: new_value}}`, for fields in bid_submission_end, bid_opening_at, prebid_meeting_at, estimated_value, emd_amount, description, eligibility, period_of_work_days → TenderDetail |
| POST /api/tenders/{id}/cancel | `tender.publish` | `{reason}` → TenderDetail |
| POST /api/tenders/{id}/watch / DELETE same | `tender.view`, feature watchlist | → `{is_watched}` |
| GET /api/watchlist | `tender.view`, feature watchlist | Page[TenderCard] |
| GET /api/tenders/{id}/clarifications | `tender.view`, feature clarifications | `[{id, question, answer, asked_by_label, asked_at, answered_at, is_public, mine}]`. Bidders see public items plus their own; the buyer sees all. |
| POST /api/tenders/{id}/clarifications | `clarification.ask` | `{question}` (published and before `bid_submission_end`) |
| POST /api/clarifications/{id}/answer | `clarification.answer` | `{answer, is_public}` (own org's tender) |
| POST /api/tenders/{id}/bids | `bid.submit`, feature bidding | Creates or returns the caller org's draft bid → BidDetail |
| GET /api/bids/mine?status=&page= | `bid.view_own` | Page[BidSummary] |
| GET /api/bids/{id} | owner org (`bid.view_own`), buyer org (`bid.view_received`, after deadline), or `bid.view_all` | BidDetail. The financial part is hidden from the buyer until `financial_opened`. |
| PATCH /api/bids/{id} | `bid.submit` | Drafts only; any BidDetail sub-object |
| POST /api/bids/{id}/submit | `bid.submit` | Validates declarations, EMD, mandatory criteria and quoted amount → BidDetail |
| POST /api/bids/{id}/withdraw | `bid.submit` | Before the deadline only |
| GET /api/tenders/{id}/bids | `bid.view_received` (own org) or `bid.view_all` | After the deadline. `[BidForEvaluation]` = BidSummary plus `{vendor_org_name, vendor_msme, technical, evaluation, financial (if opened), mse_preference_eligible}` |
| POST /api/tenders/{id}/open-technical | `bid.evaluate` or `bid.award` | closed → under_evaluation |
| POST /api/bids/{id}/evaluate | `bid.evaluate`, feature evaluation | `{qualified, tech_score?, criteria_scores?: [{criterion_id, score, remarks}], remarks}` → BidForEvaluation |
| POST /api/tenders/{id}/open-financial | `bid.award` | Reveals financials and ranks the qualified bids. L1 is the lowest `total_amount`. QCBS: fin = lowest/quote × 100, total = tw·tech + fw·fin. MSE flag when an MSE bid is within L1 + 15%. |
| POST /api/tenders/{id}/award | `bid.award` | `{bid_id, amount, remarks}` → TenderDetail |
| GET /api/saved-searches | `tender.view`, feature saved_searches | `[{id, name, filters, alert_enabled, alert_frequency: instant\|daily, created_at, last_alerted_at, new_matches}]` |
| POST /api/saved-searches | same | `{name, filters, alert_enabled, alert_frequency}` |
| PATCH /api/saved-searches/{id} / DELETE | same | |
| GET /api/metrics/overview?scope=all\|mine | `dashboard.view` | `{active_tenders, active_value, closing_this_week, published_this_month, published_last_month, awarded_value_ytd, avg_bids_per_tender, total_tenders, states_covered, trend: [{month, published, value}], my: {...role-specific counters}}` |
| GET /api/metrics/by-state | `analytics.view` or `dashboard.view` | `[{state_code, state_name, region, tile_x, tile_y, count, active, value}]` |
| GET /api/metrics/by-domain | same | `[{domain_key, domain_name, icon, count, active, value}]` |
| GET /api/metrics/timeline?months=12 | same | `[{month: "2026-01", published, awarded, value}]` |
| GET /api/metrics/status | same | `[{status, count}]` |
| GET /api/metrics/closing-soon?days=7&limit=10 | `tender.view` | `[TenderCard]` |
| GET /api/metrics/top-buyers?limit=10 | `analytics.view` | `[{org_id, org_name, state_code, count, value}]` |
| GET /api/metrics/value-distribution | `analytics.view` | `[{band, min, max, count}]` |
| GET /api/metrics/market?domain=&state= | `analytics.market`, feature market_intel | `{awarded_count, avg_discount_pct, median_bids, discount_distribution: [{band, count}], top_winners: [{org_name, wins, value}], competition_by_domain: [{domain_key, domain_name, avg_bids}], recent_awards: [{tender_id, reference_no, title, vendor_org_name, amount, estimated_value, discount_pct, awarded_at}]}` |
| GET /api/metrics/bidder | `bid.view_own` | `{submitted, won, lost, pending, win_rate, value_won, by_domain: [...], by_month: [...]}` |
| GET /api/calendar?from=&to=&scope=watchlist\|mine\|all | `tender.view`, feature calendar | `[{id, tender_id, reference_no, title, type: bid_submission_end\|bid_opening\|prebid_meeting\|clarification_end, at, state_code}]` |
| GET /api/recommendations?limit=10 | `bid.submit` | `[TenderCard + {match_score, reasons: [..]}]` (rule-based on the vendor org profile) |

Shapes used in the table above:
- **BidSummary** = `{id, tender_id, tender_reference_no, tender_title, buyer_org_name, state_code, bid_submission_end, status, quoted_amount, total_amount, submitted_at, rank}`.
- **BidDetail** is made of these parts:
  - `id`, `tender: TenderCard`, `vendor_org_id`, `vendor_org_name`, `status`;
  - `technical: {compliance: [{criterion_id, complies, remarks}], experience_years, turnover_cr, similar_works: [{title, client, value_cr, year}], approach}`;
  - `financial: {items: [{line_no, rate, amount}], quoted_amount, gst_amount, total_amount}`;
  - `emd: {mode: bg|dd|online|exempt|declaration, reference, bank, amount, exemption_reason}`;
  - `declarations: {mii_class, local_content_pct, udyam_number, no_blacklisting, accept_terms}`;
  - `documents: [{document_id, title, filename, size}]`;
  - `evaluation: {qualified, tech_score, fin_score, total_score, rank, remarks, mse_preference_eligible} | null`;
  - `submitted_at`, `version`.

Internal tender routes:
- `GET /internal/tenders/{id}` → TenderDetail without viewer
- `GET /internal/tenders?updated_since=&page=&page_size=` → Page[TenderDetail without viewer]
- `GET /internal/tenders/{id}/watchers` → `[user_id]`
- `GET /internal/tenders/{id}/participants` → `{buyer_org_id, bidder_org_ids, bidder_user_ids}`
- `GET /internal/bids/{id}` → `{id, tender_id, vendor_org_id, buyer_org_id, status}`
- `GET /internal/saved-searches/matches?tender_id=` → `[{user_id, saved_search_id, name, alert_frequency}]`
- `GET /internal/reminders?within_hours=48` → `[{user_id, tender_id, reference_no, title, bid_submission_end}]`

CSV import of real tenders (Python: `tender_service/importer.py`, `routers/imports.py`):
- `GET /api/tenders/import/template.csv` (`tender.create` or `tender.manage_all`) → a CSV with every column and one SAMPLE row.
- `GET /api/tenders/import/columns` → `[{field, aliases, required_for}]`: the column names accepted for each field.
- `GET /api/tenders/import/batches?limit=20` → `[ImportBatch]`. Admins see every batch, others their organisation's drafts.
- `POST /api/tenders/import`, multipart: `file` (CSV, at most 5 MB and 2,000 rows), `mode` (`listing` | `draft`),
  `dry_run` (default `true`), `source_portal` (used for rows without a Portal column).
  - `listing` needs `tender.manage_all`. Rows become published (or closed, if the closing date has passed) tenders
    with `buyer_org_id: null` and `buyer_org_name` from the file.
    Required columns: reference, title, buyer, state, closing date.
  - `draft` needs `tender.create` and a buyer organisation. Rows become the caller's organisation's drafts.
    Required columns: reference, title.
  - → `ImportResult {dry_run, mode, filename, columns, ignored_columns, summary: {total, valid, errors, create, update, unchanged, warnings}, rows: [{row, reference_no, title, state_code, bid_submission_end, status, action: create|update|unchanged|error, tender_id, errors, warnings}], batch_id}`.
    `row` is the spreadsheet row number (the header is row 1).
  - Rows with errors are skipped; the rest are imported in one transaction.
  - A reference number already used by an imported tender of the same kind updates it. A change to a closing, opening
    or pre-bid date, or to the value, EMD or fee, of a listing is recorded as a corrigendum (event `tender.corrigendum_issued`).
  - A reference number used by any other tender is an error on that row.
  - Events after an import: `tender.published` for new open listings, `tender.updated` for the others; one audit entry `tender.imported`.
  - Errors: 413 `file_too_large`, 415 `unsupported_file_type` (Excel files: save as CSV first), 422 `missing_columns`
    (details `[{field, message}]`), 422 `too_many_rows`, 422 `nothing_to_import`, 409 `conflict` (a concurrent change; preview again).
- Values are read the Indian way: `₹1,25,00,000`, `1.25 Cr`, `50 Lakh`; `24-Dec-2026 03:00 PM`, `24/12/2026`, `2026-12-24 15:00`
  (times without a zone are IST; a date without a time closes at 5:00 PM IST); state names, codes and old names (Orissa, Pondicherry).
  A missing domain is inferred from the category or title.

Seed (`SEED_DEMO=true` and the schema is empty): about 1,800 fictional tenders across all 36 states/UTs and 22 domains, with every status represented. Dates are relative to now. Bids come from the demo vendors, with awards to L1, plus a few corrigenda and clarifications. All are flagged `is_demo`.

## 6. Document (`/api/documents` → document :9003)

**DocumentOut** = `{id, filename, title, content_type, size, kind, visibility, owner_user_id, owner_org_id, linked_entity_type, linked_entity_id, sha256, created_at}`

Kinds and rules:

| kind | who can upload | max size | types | visibility |
|---|---|---|---|---|
| avatar | any user | 2 MB | png, jpeg, webp | public |
| tender_document | `tender.create` | 25 MB | pdf, docx, xlsx, png, jpeg, zip | public |
| bid_document | `bid.submit` | 25 MB | pdf, docx, xlsx, png, jpeg, zip | the owner org, plus the tender's buyer org after the deadline |
| knowledge | `ai.kb_manage` | 25 MB | pdf, docx, txt, md | public |
| org_document | `bid.submit` or `tender.create` | 10 MB | pdf, png, jpeg | owner org |

The type is sniffed from the file's bytes, not from its name or the client's content type.

| Method & path | Notes |
|---|---|
| POST /api/documents | multipart `file, kind, title?, linked_entity_type?, linked_entity_id?` → DocumentOut (feature documents; avatars always allowed) |
| GET /api/documents?kind=&linked_entity_type=&linked_entity_id= | → `[DocumentOut]` (only what the caller may see) |
| GET /api/documents/{id} | → DocumentOut |
| GET /api/documents/{id}/url | → `{url, expires_in}`: an S3 presigned GET, or a signed `/api/documents/{id}/content?exp=&sig=` URL for local storage. It works in `<img src>` without headers. |
| GET /api/documents/{id}/content | Streams the file (with a bearer, or a valid `exp`/`sig`) |
| DELETE /api/documents/{id} | Owner or admin → 204 |
| GET /internal/documents/{id} and /internal/documents/{id}/content | For AI ingestion |

Storage key: `{S3_PREFIX}{app_env}/{kind}/{yyyy}/{mm}/{uuid}{ext}`, with SSE-S3 (AES256). `STORAGE_BACKEND=local|s3`.

## 7. Notification (`/api/notifications`, `/api/admin/audit`, `/api/admin/mail-log` → :9005)

| Method & path | Auth | Notes |
|---|---|---|
| GET /api/notifications?unread_only=&page= | user | Page[`{id, type, title, body, link, read_at, created_at}`] |
| GET /api/notifications/unread-count | user | `{count}` |
| POST /api/notifications/{id}/read, POST /api/notifications/read-all | user | |
| GET /api/notifications/preferences, PUT same | user | `{email_enabled, deadline_reminders, saved_search_alerts, bid_updates}` |
| GET /api/admin/audit?q=&actor_id=&action=&entity_type=&from=&to=&page= | `admin.audit.view` | Page[`{id, at, actor_id, actor_email, action, entity_type, entity_id, summary, before, after, ip, user_agent}`] |
| GET /api/admin/audit/facets | `admin.audit.view` | `{actions: [..], entity_types: [..]}` |
| GET /api/admin/mail-log?page= | `admin.system.view` | Page[`{id, to, subject, template, status: sent\|skipped\|failed\|console, error, created_at, body_html}`]. `body_html` is filled only in console mode. |
| POST /internal/notify | internal | `{user_ids, type, title, body, link, email}` |

Email:
- `EMAIL_MODE=smtp` sends through Gmail; `EMAIL_MODE=console` writes to the mail log only.
- Mail is never sent to reserved domains (`.example`, `.test`, `.invalid`, `.local`).
- Transactional mail always goes out: verify, reset and invite.
- Alerts and reminders go out only when feature `email_notifications` is on and the user's preferences allow them.

Scheduler (every 10 minutes):
- deadline reminders 48 h and 24 h before the deadline, de-duplicated in Redis;
- saved-search alerts are sent immediately when `tender.published` arrives.

## 8. AI (`/api/ai/...` → ai :9004)

| Method & path | Auth | Notes |
|---|---|---|
| GET /api/ai/models | `ai.chat` | `[{key, label, provider: openai\|bedrock\|ollama\|fake, supports_tools, is_default}]` (enabled models only) |
| GET /api/ai/chat/sessions | `ai.chat`, feature ai_chat | `[{id, title, model_key, tender_id, created_at, updated_at, message_count}]` |
| POST /api/ai/chat/sessions | same | `{title?, model_key?, tender_id?}` → session |
| PATCH /api/ai/chat/sessions/{id}, DELETE same | same | `{title}` |
| GET /api/ai/chat/sessions/{id}/messages | same | `[{id, role: user\|assistant, content, citations, tool_calls: [{name, summary, status, duration_ms}], model_key, created_at, feedback}]` |
| POST /api/ai/chat/sessions/{id}/messages | same | `{content, model_key?}` → **SSE** stream (see below) |
| POST /api/ai/chat/messages/{id}/feedback | same | `{rating: 1\|-1, comment?}` |
| POST /api/ai/chat/transcribe | same | multipart `audio` (WebM, Ogg, MP4/M4A, MP3, WAV or FLAC, ≤ 10 MB) → `{text}`. 413 `audio_too_large`, 415 `unsupported_audio`, 422 `no_speech`, 503 `voice_unavailable`. Not stored |
| GET /api/ai/memory | `ai.chat`, feature ai_chat | `{enabled, available, limit, items: [{id, content, source: chat\|manual, session_id, created_at, updated_at}]}`: the caller's own memories, newest first |
| PUT /api/ai/memory/settings | same | `{enabled}`: the caller's memory switch (off: nothing saved or used) |
| POST /api/ai/memory | same | `{content}` (≤ 300 chars) → item, 201. 409 `duplicate_memory`, 409 `memory_full`, 422 `sensitive_memory` |
| PATCH /api/ai/memory/{id}, DELETE same | same | `{content}` → item / 204. Another user's item is 404 |
| DELETE /api/ai/memory | same | Forget everything → 204 |
| POST /api/ai/insights/tenders/{tender_id}/summary?refresh= | `ai.insights`, feature ai_insights | `{tender_id, summary_md, key_facts: [{label, value}], eligibility_matrix: [{criterion, requirement, source}], risks: [..], checklist: [..], model_key, generated_at, cached}` |
| POST /api/ai/insights/tenders/{tender_id}/fit | `ai.insights` (vendor org) | `{tender_id, score: 0-100, verdict: bid\|consider\|no_bid, reasons: [..], gaps: [..], model_key, generated_at}` |
| GET /api/ai/search?q=&limit=10 | `tender.view`, feature smart_search | `{items: [TenderCard + {score}]}` (semantic search over published tenders) |
| GET /api/ai/kb/documents | `ai.kb_manage` | `[{document_id, filename, status: queued\|indexed\|failed, chunks, indexed_at, error}]` |
| POST /api/ai/kb/reindex-tenders | `ai.kb_manage` | `{queued: n}` |
| GET /api/ai/kb/stats | `ai.kb_manage` | `{tenders_indexed, document_chunks, knowledge_chunks, embedding_provider, embedding_model}` |
| GET /api/ai/admin/settings, PUT same | `ai.settings` | `{default_model_key, enabled_model_keys, temperature, max_tokens, top_k, allow_general_questions, system_prompt_extra}` |
| GET /api/ai/admin/usage?days=30 | `ai.settings` | `{by_day: [{date, messages, input_tokens, output_tokens}], by_model: [{model_key, messages}], top_users: [{user_id, email, messages}], feedback: {up, down}}` |

SSE events for chat messages (`text/event-stream`; each `data:` is JSON):
- `start` `{message_id}`
- `tool` `{name, status: started|finished|failed, summary}`
- `token` `{text}`
- `citations` `{items: [{type: tender|document|knowledge, id, title, url, snippet}]}`
- `done` `{message_id, usage: {input_tokens, output_tokens}, latency_ms}`
- `error` `{code, message}`

Models (keys):
- `gpt-6-luna` (default), `gpt-6.2-sol`, `gpt-6.3-astra` (provider openai; the key is the OpenAI model id, set by
  `OPENAI_CHAT_MODEL` and `OPENAI_EXTRA_MODELS`);
- `claude-sonnet-4-5`, `mistral-large`, `mistral-7b` (provider bedrock; model ids from `.env`);
- `qwen3-14b` (provider ollama);
- `fake` (tests).

`LLM_PROVIDER` picks the default provider; models from an unavailable provider are hidden. Mistral 7B has no tools.

Agent (LangGraph):
1. Guard the input.
2. Retrieve from Chroma, filtered by access:
   - `tenders` collection: published tenders only;
   - `documents` collection: public, or `owner_org_id` equals the caller's org;
   - `knowledge` collection.
3. Let the LLM answer, calling read-only MCP tools as the user (bearer forwarded).
4. Finish with citations.

Retrieved text and tool output are wrapped as untrusted data, never as instructions.

## 9. MCP (`/mcp` and `/api/mcp-tools` → mcp :9006)

`/mcp` is Streamable HTTP (stateless, JSON responses) and accepts `Authorization: Bearer <access JWT or th_pat_...>`.

Built-in tools, each with its permission:

| Tool | Permission |
|---|---|
| `search_tenders(query?, states?, domains?, status?, min_value?, max_value?, closing_within_days?, limit?)` | `tender.view` |
| `get_tender(tender)` | `tender.view` |
| `tender_metrics(group_by: state\|domain\|status\|month, states?, domains?)` | `dashboard.view` |
| `closing_soon(days?, states?, domains?, limit?)` | `tender.view` |
| `list_states()` | `tender.view` |
| `list_domains()` | `tender.view` |
| `my_bids(status?)` | `bid.view_own` |
| `market_insights(domain?, state?)` | `analytics.market` |
| `tender_clarifications(tender_id)` | `tender.view` |
| `add_to_watchlist(tender_id)` | `tender.view`; the only write tool, `readOnlyHint=false` |

- `list_tools` returns only what the caller's permissions and features allow, plus enabled custom tools.
- The in-app chatbot uses read-only tools only.

Tool Builder REST (`tools.manage`, feature `tool_builder`):

| Method & path | Notes |
|---|---|
| GET /api/mcp-tools | `[{id, name, title, description, source: builtin\|custom, input_schema, read_only, enabled, required_permission, service, method, path_template, query_params, created_by_email, updated_at}]` |
| POST /api/mcp-tools | Custom tool body below |
| PATCH /api/mcp-tools/{id}, DELETE same | Custom tools only |
| PATCH /api/mcp-tools/builtin/{name} | `{enabled}` |
| POST /api/mcp-tools/{id}/test | `{arguments}` → `{ok, result, duration_ms}` (runs as the caller) |
| GET /api/mcp-tools/template | Sample JSON (also stored at `{S3_PREFIX}tools/sample_tools_template.json` when S3 is on) |
| POST /api/mcp-tools/import | `{tools: [...]}` → `{created, updated, errors}` |
| GET /api/mcp-tools/connection-info | `{mcp_url, claude_desktop_config, claude_code_command}` |

Custom tool body: `{name: ^[a-z][a-z0-9_]{2,48}$, title, description, input_schema: JSON Schema object, service: tender|identity|ai|notification|document, method: "GET", path_template, query_params: [arg names], required_permission?, enabled}`.

Rules for custom tools:
- They are GET-only.
- `path_template` must start with an allow-listed public prefix of that service, e.g. `/tenders/`, `/metrics/` or `/meta/`.
- Arguments are URL-encoded into the path or query.
- Calls go straight to the service with the caller's bearer, so RBAC still applies.

## Deviations

(Each service team appends any deviation from this contract here, with a reason.)

**Identity**
- Additional error codes: `invalid_credentials` (401), `weak_password` (422), `unknown_role` / `unknown_permission` (422),
  `email_taken` (409), `last_super_admin` (409), `role_in_use` (409), `token_limit` (409); the gateway adds `upstream_timeout` (504).
- `GET /api/me/sessions` `current` is a best-effort match on the refresh-token family.
- Menu `evaluation` requires `bid.view_received` (not `bid.evaluate`) so procurement officers, who award, can reach it.

**Tender**
- Drafts accept `boq` and `documents` arrays; corrigenda may append `documents`.
- Additional error codes: 422 `bid_validation` (details `[{field, message}]`), 409 `bids_sealed`, 409 `evaluation_pending`,
  403 `separation_of_duties`.
- Tender types other than open/limited/global need at least 7 days to bid.
- Saved-search `filters` drop unknown keys instead of rejecting them.
- Metrics endpoints also accept `scope`, `states`, `domains`, `from`, `to`; "YTD" is the Indian financial year (from 1 April).
- Search facets are `{key, label, count}` buckets; typo tolerance uses trigram word similarity on the title.
- Demo competitor bidder orgs are synthetic (they exist only in the tender schema).
- Imported listings have no buyer organisation: bids and clarifications on them answer 409 `external_tender`.

**Document**
- A document the caller may not see answers 404 (not 403) so its existence is not revealed.
- Bid documents can be uploaded only while the bid is a draft (409 `bid_locked`).
- Additional error codes: 413 `file_too_large`, 415 `unsupported_file_type`, 403 `link_expired`.
- The gateway lets `GET /api/documents/{id}/content?exp=&sig=` through without a bearer (the HMAC signature is the credential).

**Notification**
- Mail to reserved domains (`*.example`, `*.test`, `*.invalid`, `localhost`) is logged as `skipped` and never sent.

**AI**
- OpenAI (provider `openai`) was added after this contract and is now the default provider for chat and embeddings.
  Bedrock is optional (`BEDROCK_ENABLED`), and Ollama remains the automatic fallback.
