# Obraz aplikacji pielgrzyma: build Vite -> nginx (non-root).
# ADR-0009 § 5: obraz wieloetapowy, użytkownik nieuprzywilejowany, wersje
# obrazów bazowych przypięte (bez `latest`).
#
# Kontekst budowania: katalog główny repozytorium (npm workspaces).
#   docker build -f infra/docker/web.Dockerfile -t ordynariat-web .

# --- baza serwowania (łatka bezpieczeństwa) -------------------------------
# Obraz upstream z 19.10.2026 zawiera brotli-libs 1.2.0-r1 (CVE-2026-111497,
# CRITICAL). Poprawka 1.2.1-r0 jest w repo Alpine v3.24, ale upstream nie
# przebudował obrazu - podnosimy pakiet jawnie (ADR-0043). Ten sam etap
# buduje i skanuje security.yml (`--target nginx-base`).
FROM nginxinc/nginx-unprivileged:1.31.7-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e AS nginx-base
USER root
RUN apk add --no-cache 'brotli-libs=1.2.1-r0'
USER 101

# --- baza etapu budowania (łatka bezpieczeństwa) --------------------------
# Node 24 LTS (ADR-0065). npm z obrazu upstream bywa opóźniony wobec łatek
# (node:22 dołączał w npm 10 cross-spawn 7.0.6, CVE-2026-137199, CRITICAL).
# Pin npm 11 trzyma wersję pod kontrolą (ADR-0058). Ten sam etap
# buduje i skanuje security.yml (`--target node-base`).
FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4 AS node-base
RUN npm install -g npm@11.21.3

# --- etap budowania -------------------------------------------------------
FROM node-base AS build

WORKDIR /app
ENV HUSKY=0
# Aplikacja przeglądarkowa używa onnxruntime-web; pomijamy pobieranie ciężkich
# binarek CUDA dla onnxruntime-node podczas `npm ci` (ADR-0059).
ENV ONNXRUNTIME_NODE_INSTALL=skip

# Manifesty najpierw - warstwa `npm ci` jest cache'owana do zmiany zależności.
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY packages/shared/package.json packages/shared/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui/package.json packages/ui/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
# Testy w apps/web importują budżety i skrypt budżetu (P-08) - vue-tsc
# sprawdza także pliki __tests__, więc te ścieżki muszą istnieć w obrazie.
COPY scripts/check-bundle-size.mjs scripts/check-bundle-size.mjs
COPY scripts/sync-documents.mjs scripts/sync-documents.mjs
# Vite config importuje plugin CSP (scripts/csp.mjs) - bez niego build TS failuje.
COPY scripts/csp.mjs scripts/csp.d.mts scripts/
COPY docs/to_display docs/to_display
COPY tests/lighthouse tests/lighthouse

# Adres API jest publiczny (nie sekret) i wstrzykiwany w czasie budowy.
ARG VITE_PB_URL
RUN test -n "$VITE_PB_URL" || (echo 'BŁĄD: brak VITE_PB_URL (publiczny adres API)' >&2; exit 1)
ENV VITE_PB_URL=${VITE_PB_URL}

# Konta demo włączamy wyłącznie przez jawny build arg (development).
# Produkcyjny obraz nie dostaje tej zmiennej.
ARG VITE_DEMO_ACCOUNTS=
ENV VITE_DEMO_ACCOUNTS=${VITE_DEMO_ACCOUNTS}

# Publiczny klucz VAPID (nie sekret) - bez niego przełącznik powiadomień
# kończy się błędem konfiguracji.
ARG VITE_VAPID_PUBLIC_KEY=
ENV VITE_VAPID_PUBLIC_KEY=${VITE_VAPID_PUBLIC_KEY}

# Demo za basic-auth: token PocketBase jedzie w X-PB-Token (Caddy zamienia go
# na Authorization przed API). Puste = domyślne Authorization.
ARG VITE_PB_TOKEN_HEADER=
ENV VITE_PB_TOKEN_HEADER=${VITE_PB_TOKEN_HEADER}

# Zewnętrzne lustro modeli (Cloudflare R2, ADR-0098); puste = /models na tym serwerze.
ARG VITE_MODEL_MIRROR_URL=
ENV VITE_MODEL_MIRROR_URL=${VITE_MODEL_MIRROR_URL}

RUN npm run build -w @ordynariat/web

# --- etap serwowania ------------------------------------------------------
FROM nginx-base AS runtime

COPY infra/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
