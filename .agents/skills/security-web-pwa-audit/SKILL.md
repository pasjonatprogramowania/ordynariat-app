---
name: security-web-pwa-audit
description: 'Run OWASP audit of Vue 3 + Quasar PWA: auth, XSS, CSP headers, service worker cache and offline trust. Use when testing PWA security.'
---

# Web/PWA security audit (OWASP)

## When to use

- "sprawdź bezpieczeństwo aplikacji", pre-release security review, after auth/PWA changes.

## Inputs

- Running app URL (e.g. http://localhost:8080) and API URL.
- Source tree; test accounts per role (anon, user, admin).

## Workflow

1. **Map trust boundaries**: browser UI → Caddy → API → DB; service worker cache; localStorage/sessionStorage/IndexedDB; third-party origins (must be none or allowlisted).
2. **Headers/TLS** (`curl -sI <url>`): require `Content-Security-Policy` (`script-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS on HTTPS. Flag `unsafe-inline`/`unsafe-eval` in `script-src`.
3. **Auth/session**: OTP flow, token storage, logout clears token + API caches, expired/invalid token behavior, no tokens in URLs/logs, no OTP in responses (except explicit dev allowlist).
4. **Client-side trust**: UI guards are not security. Verify every admin action is rejected by API for non-admin. Tamper localStorage role → still denied.
5. **XSS**: inject `<img onerror>`, `<script>`, `javascript:` into every free-text field (profile, map point, search). Must render escaped; no inline handlers; no `v-html` on user data.
6. **PWA cache**: private API responses must be `NetworkOnly`; after logout `caches.keys()` should not contain private data; precache only public assets.
7. **Clickjacking/CORS**: page not embeddable; API CORS limited to own origin; no credentials on wildcard.
8. **File/URL handling**: uploads validated, external links `rel="noopener noreferrer"`, map tile/iframe origins in CSP allowlist.
9. **Client secrets**: grep bundle for API keys, tokens, passwords; only public config allowed.
10. **Report**: severity (Critical/High/Medium/Low), evidence (request/response/screenshot), affected file:line, fix, retest steps.

## Red flags (auto-fail)

- Admin data readable anonymously; OTP/test endpoint exposing codes in prod; private data in Cache Storage after logout; `innerHTML` from user input; token in query string; CSP missing or `script-src *`.
