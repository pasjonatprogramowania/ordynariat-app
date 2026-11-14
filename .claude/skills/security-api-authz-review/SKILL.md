---
name: security-api-authz-review
description: 'Review PocketBase/HTTP API auth & authz: role matrix, anon/user/admin access, IDOR, OTP brute force, CORS. Use when auditing API rules/sessions.'
---

# API auth & authz review

## When to use

- New collection, rule change, "czy można edytować bez uprawnień", OTP/session hardening.

## Workflow

1. **Inventory endpoints**: collections (list/view/create/update/delete), auth endpoints (request-otp, auth-with-otp, refresh), custom `/api/ordynariat/*` routes (profile, gdpr, ical, delete-participant, test/last-otp).
2. **Read rules at runtime** (admin token): `GET /api/collections/<name>` → listRule/viewRule/createRule/updateRule/deleteRule. Compare with migration intent; runtime wins.
3. **Build matrix** roles {anon, user A, user B, admin} × operations. Expected: anon only public published content + registration; user only own record; admin per rules. No rule = superuser only (null).
4. **Execute with curl/PowerShell**, record status + body size (avoid dumping PII):
   - anon list private collections → empty/401/403
   - user A reads B's participant/profile → denied/empty
   - user PATCH own `role=admin` → rejected
   - anon PATCH/DELETE content → rejected
   - crafted filter `" || 1=1` → no 500/leak.
5. **Session**: OTP TTL/length, per-email/IP limits, brute-force lockout, resend cooldown, token expiry, logout invalidation (PB stateless tokens remain valid until expiry — document), no token/OTP in logs.
6. **Rate limits**: anonymous participant create (429 after N), OTP request (429), auth attempts.
7. **Enumeration**: request-otp and errors must not reveal account existence.
8. **Custom endpoint hygiene**: auth required where needed, field whitelist (no `role`), method correctness (no state change on GET), admin-only enforcement server-side.
9. **Report** matrix + findings with curl reproduction and file:line rule source.

## Pass criteria

Every private collection denies anon; cross-user access denied; role escalation impossible; limits return 429; no secret/PII in responses/logs.
