---
name: security-threat-model-stride
description: 'Run STRIDE threat modeling & risk scoring on web apps: map assets, trust boundaries, threats and controls. Use for feature/arch security reviews.'
---

# STRIDE threat model

## When to use

- New feature/flow, architecture review, prioritizing security backlog, "wymyśl realne przypadki ataków".

## Workflow

1. **Assets**: PII (participants, health notes, emergency contacts), credentials/OTP, admin data, content licensing, availability offline.
2. **Components & boundaries**: browser/PWA cache → Caddy → PocketBase API → SQLite volume; email/SMTP; OSM tiles; push worker; backups.
3. **STRIDE per boundary**:
   - Spoofing: OTP interception/brute force, stolen token, fake admin.
   - Tampering: client-side role change, direct API writes, tampered offline queue, cache poisoning.
   - Repudiation: missing access logs for sensitive actions.
   - Information disclosure: IDOR, over-broad rules, PII in logs/cache, error verbosity, enumeration.
   - Denial of service: anonymous registration spam, OTP flood, backup/retention job, push worker.
   - Elevation: self-granted role, custom endpoint without admin check, filter injection.
4. **Score** likelihood (1-3) × impact (1-3); Critical ≥6, High 4-5, Medium 3, Low ≤2.
5. **Controls + tests**: one concrete test per threat (manual or automated), owner, retest.
6. **Output**: threat table (ID, component, threat, score, control, test), top-5 risks, assumptions/open questions.

## Rules

- Every threat must be realistic for THIS app (no generic filler).
- Prefer server-side enforcement; UI guards are not controls.
- Include abuse cases (spam, scraping, mass export), not only break-ins.
