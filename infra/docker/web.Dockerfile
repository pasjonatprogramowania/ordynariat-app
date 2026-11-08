# Obraz aplikacji pielgrzyma: build Vite -> nginx (non-root).
# ADR-0009 § 5: obraz wieloetapowy, użytkownik nieuprzywilejowany, wersje
# obrazów bazowych przypięte (bez `latest`).
#
# Kontekst budowania: katalog główny repozytorium (npm workspaces).
#   docker build -f infra/docker/web.Dockerfile -t ordynariat-web .

# --- etap budowania -------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app
ENV HUSKY=0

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

RUN npm run build -w @ordynariat/web

# --- etap serwowania ------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.31.7-alpine AS runtime

COPY infra/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
