# Obraz panelu organizatora: build Vite z base `/admin/` -> nginx (non-root).
# ADR-0007 § 2: panel jest hostowany pod podścieżką, więc `base` i fallback
# SPA muszą być spójne. ADR-0009 § 5: obraz wieloetapowy i nieuprzywilejowany.
#
# Kontekst budowania: katalog główny repozytorium (npm workspaces).
#   docker build -f infra/docker/admin.Dockerfile -t ordynariat-admin .

# --- etap budowania -------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app
ENV HUSKY=0

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY packages/shared/package.json packages/shared/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui/package.json packages/ui/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/admin ./apps/admin
# Vite config importuje plugin CSP (scripts/csp.mjs) - bez niego build TS failuje.
COPY scripts/csp.mjs scripts/csp.d.mts scripts/

ARG VITE_BASE_PATH=/admin/
ARG VITE_PB_URL
RUN test -n "$VITE_PB_URL" || (echo 'BŁĄD: brak VITE_PB_URL (publiczny adres API)' >&2; exit 1)
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
ENV VITE_PB_URL=${VITE_PB_URL}

# Konta demo włączamy wyłącznie przez jawny build arg (development).
ARG VITE_DEMO_ACCOUNTS=
ENV VITE_DEMO_ACCOUNTS=${VITE_DEMO_ACCOUNTS}

RUN npm run build -w @ordynariat/admin

# --- etap serwowania ------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.31.7-alpine AS runtime

COPY infra/docker/nginx.admin.conf /etc/nginx/conf.d/default.conf
# Panel jest serwowany pod /admin/, a Vite buduje assety z prefiksem
# /admin/assets/... - dlatego dist trafia do podkatalogu `admin`.
COPY --from=build /app/apps/admin/dist /usr/share/nginx/html/admin

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
