---
name: add-connector
description: Research-first evaluation of a third-party data source for Duct (OAuth, scopes, quotas, APIs) using official docs via web search, then map findings to repo structure.
argument-hint: "<VendorOrProduct> [optional slug for saved memo]"
metadata:
  internal: "true"
---

Evaluate and scaffold a new **Duct connector** in two layers: (1) a **Connector research memo** backed by **current official documentation**, discovered through **heavy use of web search** (and fetching doc pages when snippets are thin); (2) a **compact map** of where wiring lives in this monorepo. Stop there: implementation starts only after the memo is reviewed.

## When to use

- User names a product or API (e.g. Mixpanel, GA4 Data API, Google Search Console, Stripe Billing read-only).
- User wants go/no-go facts: auth model, scopes, quotas, prerequisites, and which endpoints support **read-only** reporting.

## Usage

```
/add-connector "<VendorOrProduct>" [memo-slug]
```

Examples:

```
/add-connector "Google Analytics 4 Data API"
/add-connector "Mixpanel" mixpanel
```

If the user does **not** ask for a file, deliver the **Connector research memo** in chat. If they ask to save it, write it as a dated record, `docs/engineering/YYYY-MM-DD-<slug>-connector-research.md`, with the author and date line every doc carries (`docs/README.md`, Naming).

---

## Phase 0 — Web search protocol (mandatory)

Complete this **before** filling the memo. Prefer **primary sources** over blogs or forums.

1. **Start official:** Search vendor developer docs (e.g. narrow to the vendor domain or `site:developers.google.com` for Google APIs). Use queries like `"<product> API authentication"`, `"<product> OAuth scopes"`, `"<product> rate limits"`.
2. **Follow up:** Run additional searches for OAuth app verification / consent, quotas, pagination, API versioning, deprecation notices, and **sandbox vs production**.
3. **Cross-check freshness:** Many analytics APIs version by year or have sunset dates—confirm the doc revision or announcement date; prefer the latest stable API name.
4. **Conflicts:** If sources disagree, **vendor documentation wins** over Stack Overflow or generic tutorials.
5. **Deep pages:** When search results are vague, open or fetch the exact doc URL (overview + auth + reference) until specifics (URLs, scope strings, limits) are confirmed.

**Citations:** Where possible, every subsection (A1–A7) should reference **at least one official doc URL**. Use full URLs in the memo.

**Done when:** every memo subsection A1–A7 has an official doc page that
supports it, or a stated "not documented / N/A", and every conflict between
sources is settled in favor of the vendor's docs.

---

## Phase A — Connector research memo (main deliverable)

Produce markdown with these sections. Use **today’s** docs; note the API/product version if the vendor names one. A finished memo in this shape: `docs/engineering/2026-09-28-github-connector-research.md`.

### A1. Product fit for Duct

- What **read-only** metrics or entities would feed a brief/report (align with normalize → brief → synthesis).
- What is **out of scope** (write/mutation APIs, PII-heavy surfaces, enterprise-only gates).

### A2. Authentication model (deep dive)

- **Mechanism:** OAuth 2.0 (authorization code + PKCE?), API keys, service accounts, signed JWTs, partner tokens, etc.
- **User-vs-server:** Suitable for **browser OAuth** (user connects, refresh token to app) like current Google Ads, or **server secrets only**?
- **Token lifetime:** Access vs refresh, rotation, revocation—note what Duct must store and refresh. Duct keeps every token server-side in `connector_credentials` (`backend/service/connector_store.py`), and none reaches the client; `backend/AGENTS.md` (`service/connectors.py`) explains the grant-then-claim flow.

### A3. OAuth specifics (if applicable)

If the product does **not** use OAuth, state that and skip to A4.

- **Grant types** supported; which grant Duct should use for server-side reporting.
- **Authorization and token endpoints** (and JWKS if relevant).
- **Scopes** as **full strings**: minimum set for read-only reporting vs broader; incremental / additive consent if offered.
- **Consent and verification:** Internal vs public app, sensitive or restricted scopes, **OAuth verification** or **security assessment** requirements and timelines.
- **Redirect URIs:** HTTPS rules, localhost in dev, path matching—compatibility with a public API origin (e.g. `{API_PUBLIC_URL}/auth/connectors/{id}/oauth/callback` or vendor-required paths).

### A4. Permissions, policies, and limitations

- **Account model:** Workspaces, properties, sites, MCCs—what the user must **select after connect**.
- **Roles:** Minimum role for API access; org policies that block APIs.
- **Rate limits, quotas, pagination:** Documented defaults; batch or async patterns.
- **Data freshness and history:** Latency, retention, backfill limits.
- **Compliance / region:** Data residency, PCI/HIPAA notes if relevant (e.g. payment data).

### A5. Prerequisites and setup (operator checklist)

- **Vendor-side:** Projects, apps, API enablement, billing, domain verification, approvals.
- **Duct-side (conceptual):** Env var **names** you expect later in `backend/config.py` (no implementation).

### A6. APIs Duct can use (inventory)

From the **official API reference**, list:

- **Reports/queries/endpoints** suited to periodic briefs (dimensions, metrics, date ranges).
- **Required identifiers** (property id, site URL, account id, etc.).
- **Official SDKs** (e.g. Python) vs REST—maintenance tradeoff.

### A7. Risks and open questions

- Doc gaps, deprecations, sunset dates.
- **Sandbox/test** behavior vs production.

**Done when:** the memo has all of A1–A7 (A3 may say the product does not use
OAuth), each with at least one full official doc URL where one exists, scopes
as full strings, and the API or product version named when the vendor names
one.

---

## Phase B — Duct repo structure (template only)

After the memo, add a **short** section for implementers: **what layers exist**, not how to code them. The registered connectors in `_ADAPTER_MODULES` (`backend/service/connectors.py`) are the in-tree references: Google Ads, GA4 and GitHub for OAuth, Stripe or Mixpanel for a pasted key.

| Concern | Purpose | Typical locations |
| --- | --- | --- |
| Connector registry | `ConnectorMeta` + adapter registration | `backend/service/connectors.py` (add the module to `_ADAPTER_MODULES`); the adapter under `backend/service/<vendor>/`; HTTP through `backend/service/rest.py` |
| OAuth entrypoints | Browser authorize/callback | `backend/routes/auth.py`, `/auth/connectors/{id}/oauth/...` (branches for the Google connectors and GitHub today) |
| Account listing API | The adapter's `list_accounts`, when `CAP_ACCOUNTS` is set: `POST /api/connectors/{id}/accounts` for pasted keys, `GET /api/user/connectors/{row_id}/entities` for a stored connection | `backend/routes/connectors.py`, `backend/routes/user_connectors.py` |
| Agent data | Entities the insights agent reads through `FetchData` | `backend/agents/insights/catalog/<connector>.py` (each entity names its `fetch_fn`), registered in `catalog/base.py`; fetch functions in `backend/agents/insights/fetchers.py` |
| Typed brief contract | JSON shape consumed by the app | e.g. `backend/service/google/schema.py` for Ads |
| App surfaces | Connections UI, connector logos | `app/src/app/(app)/connections/page.jsx`, `app/src/lib/connectorCatalog.js`, `app/src/components/connections/logos.jsx`, `app/src/lib/api.js` |
| Site listing | Hub card on getduct.ai/integrations, and a page once its copy is written | `scripts/integrations/connectors.py`; `scripts/build_integrations.py --check` fails in CI until the connector is listed |

**Template rule:** The research memo drives whether you reuse a Google-family OAuth stack, implement `list_accounts`, and which catalog entities the agent gets.

**Done when:** a short implementers' section follows the memo with every row
of the table above, and no code has changed.

---

## Phase C — Handoff

Close with:

1. **Recommendation:** feasible for Duct MVP, feasible with conditions, or not recommended—with reasons tied to memo sections.
2. **Suggested `connector_id` slug** (lowercase, snake_case, stable) if implementation proceeds.
3. **Open questions** requiring product or security review.

**Done when:** the memo closes with a recommendation (one of the three, tied to
memo sections), a snake_case `connector_id` if it proceeds, and the open
questions; and it is in chat, or saved under `docs/engineering/` with the
author and date line when the user asked for a file.

---

## Notes

- Detailed backend conventions: `backend/AGENTS.md`.
- Pick the in-tree connector closest in auth model as the **on-repo shape**; OAuth is one option, not a requirement.
