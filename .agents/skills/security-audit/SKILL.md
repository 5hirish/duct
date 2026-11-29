---
name: security-audit
description: Run deep local security audits for backend and app changes to catch secrets exposure, DB compromise vectors, and user privacy risks before PRs.
argument-hint: "[changed|deep]"
disable-model-invocation: true
metadata:
  internal: "true"
---

# Local security audit

Performs a local-first security audit focused on `backend/` and `app/` to reduce the chance of database compromise, secret leakage, and user-data/privacy regressions.

## Usage

- `/security-audit` -> run default `changed` audit (fast, scoped to diffs)
- `/security-audit changed` -> run changed-files-focused audit
- `/security-audit deep` -> run full deep audit over `backend/` and `app/`

## Security Policy

- **Block** on `Critical`
- **Warn** on `High` and `Medium`

## Scanner Stack (Open Source)

- `scripts/security/leak_scan.py` (betterleaks) for secrets in tracked files; it is also the pre-commit hook
- `semgrep` for code-level security patterns
- `pip-audit` for Python dependency vulnerabilities
- `npm audit` for Node dependency vulnerabilities
- Optional: `trivy` for config/IaC/container checks when relevant files exist
- Built-in fallback checks in `scripts/security/audit.py` keep core detection active even if tools are missing

## Phase 1: Confirm Scope

1. Ensure branch is clean enough to audit:
   - `git status`
2. Select mode:
   - If no argument, use `changed`
   - If argument is `deep`, run full scan
3. Resolve scan targets:
   - `changed`: staged/modified files under `backend/` and `app/`
   - `deep`: all files under `backend/` and `app/`

**Done when:** `git status` has been read and the tree is clean enough to
audit, the mode is `changed` (no argument) or `deep`, and the targets are the
changed files under `backend/` and `app/`, or all of them for `deep`.

## Phase 2: Run Security Scans

Run both scripts. `audit.py` no longer scans for secrets; `leak_scan.py` does.

```bash
python3 scripts/security/audit.py --mode changed   # or --mode deep
python3 scripts/security/leak_scan.py --all
```

`make check-security` runs `leak_scan.py --all` and the `deep` audit together.
Run `deep` before a PR update. What `audit.py` checks is in the script; its
flags are in `--help`.

**Done when:** both scripts have exited, `audit.py` in the chosen mode, and you
hold every finding they printed.

## Phase 3: Triage by Severity

Classify findings into:

- `Critical` (must block)
  - hardcoded secrets
  - obvious SQL injection or unsanitized query construction
  - missing authz in sensitive server paths
  - direct user-data exfiltration risk
- `High` (warn and fix quickly)
  - weak session/cookie/token handling
  - broad PII logging
  - serious dependency CVEs
- `Medium` (warn and track)
  - missing hardening headers/policies
  - weak privacy hygiene in non-critical flows

**Done when:** every finding is classed `Critical`, `High` or `Medium`.

## Phase 4: Remediation Guidance

For each finding, include:

1. File path and rule/tool source
2. Why it is risky
3. Quick fix recommendation
4. Follow-up test suggestion

**Done when:** every finding has its file path and rule or tool, why it is
risky, a quick fix and a follow-up test.

## Phase 5: Decision Rubric

1. If any `Critical` findings exist:
   - Fail local audit and stop before PR update
2. If only `High`/`Medium` exist:
   - Continue with warning summary and create follow-up tasks
3. If no findings:
   - Mark audit as passed

**Done when:** the audit has one outcome: failed and stopped before the PR
update (any `Critical`), passed with a warning summary and a follow-up task
per `High` or `Medium`, or passed (no findings).

## Baseline Workflow (Noise Control)

- Use `.security-audit-baseline.json` to suppress reviewed recurring findings by fingerprint.
- Create/update baseline intentionally:

```bash
python3 scripts/security/audit.py --mode deep --write-baseline
```

## Domain Mapping (What this audit protects)

- **Secrets/credentials leakage** -> OWASP ASVS V8/V9, CWE-798
- **DB compromise vectors** (injection/authz gaps) -> OWASP A01/A03, CWE-89/CWE-285
- **User-data/privacy exposure** -> OWASP A02/A09, CWE-532
- **Supply-chain dependency risk** -> OWASP A06, CWE-1104

## CI Trigger Guidance

`.github/workflows/security-audit.yml` runs the same two scripts on every PR
to `main` (`leak_scan.py --all --require`, then `audit.py --mode deep`).
