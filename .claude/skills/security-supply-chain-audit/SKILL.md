---
name: security-supply-chain-audit
description: 'Audit dependencies, license allowlist, git secrets (gitleaks), Docker digests, lockfile and SBOM hygiene. Use for pre-release security reviews.'
---

# Supply-chain & secrets audit

## When to use

- Before release/deploy, after dependency bumps, "czy repo nie ma sekretów", Docker/base-image review.

## Workflow

1. **Dependencies**: `npm audit --omit=dev --audit-level=high` (production must be 0 high/critical); review dev-only findings separately; pin versions; check abandoned packages (no release >2y).
2. **Licenses**: allowlist MIT/Apache-2.0/BSD/ISC/OFL; flag copyleft in runtime deps; keep explicit exclusions documented (e.g. lightningcss native).
3. **Lockfile integrity**: `npm ci` from clean tree; no lockfile drift; no git/file/http dependencies; registry pinned; no install scripts from untrusted packages.
4. **Secrets**: `gitleaks detect --source . --config .gitleaks.toml` (or CI job); scan working tree + full history; verify only `*.env.example` values; rotate anything real found (do not just delete).
5. **Build integrity**: Dockerfiles use pinned base images (digest/tag), checksum verification for downloaded binaries (PB_SHA256), multi-stage non-root runtime, no build secrets baked into layers.
6. **Generated artifacts**: no `pb_data`, `.env`, tokens, dumps in repo; `.gitignore` covers them; large binaries reviewed.
7. **CI gates**: security workflow runs audit + license + Trivy + gitleaks on PR; fails closed.
8. **Report**: table (package/secret → severity → action), proof commands, whether history rewrite is required (stop and ask human).

## Pass criteria

0 high/critical prod vulns; no secrets in tree/history; allowlisted licenses; pinned, checksum-verified binaries; least-privilege containers.
