# Obraz API — PocketBase 0.40.6 budowany z binarki (ADR-0011 § 2, D-02).
#
# Kontekst budowania = katalog główny repozytorium
# (compose override ustawia context ../..), więc ścieżki COPY liczone są
# od korzenia repo. Własny obraz, żeby:
#   - jednoznacznie ustalić ścieżkę wolumenu (/pb/pb_data) i port (8090),
#   - mieć kontrolę nad łańcuchem dostaw (binarka po wersji + weryfikacja SHA256),
#   - móc ustawić GOMEMLIMIT zgodnie z limitem pamięci kontenera.
#
# Zła suma SHA256 MUSI przerywać build kodem różnym od 0.

# --- etap pobierania -------------------------------------------------------
FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS download

ARG PB_VERSION=0.40.6
# Bez wartości domyślnej — build bez PB_SHA256 ma się nie powieść.
ARG PB_SHA256
ARG TARGETARCH=amd64

RUN set -eux; \
    apk add --no-cache ca-certificates wget unzip; \
    if [ -z "${PB_SHA256:-}" ]; then \
        echo "BŁĄD: brak argumentu builda PB_SHA256 — suma SHA256 pliku pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip z checksums.txt wydania v${PB_VERSION}. Ustaw ją w .env (klucz PB_SHA256) i przekaż plik do compose przez --env-file." >&2; \
        exit 1; \
    fi; \
    wget -q -O /tmp/pb.zip \
        "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip"; \
    echo "${PB_SHA256}  /tmp/pb.zip" | sha256sum -c -; \
    unzip -o -q /tmp/pb.zip -d /tmp/pb; \
    chmod +x /tmp/pb/pocketbase

# --- etap docelowy ---------------------------------------------------------
FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf

# wget — healthcheck kontenera i oczekiwanie entrypointu na /api/health;
# tzdata — strefa czasowa UTC; ca-certificates — SMTP/TLS; nodejs — seed startowy.
# apk upgrade — poprawki Alpine nowsze niż przypięty obraz bazowy (ADR-0166).
RUN apk upgrade --no-cache \
 && apk add --no-cache ca-certificates tzdata wget nodejs \
 && addgroup -S pocketbase \
 && adduser -S -u 1000 -G pocketbase pocketbase

# Katalog roboczy aplikacji (seed liczy ROOT = ../../.. od apps/api/seed/seed.mjs).
WORKDIR /app

COPY --from=download /tmp/pb/pocketbase /pb/pocketbase
COPY apps/api/docker-entrypoint.sh /pb/docker-entrypoint.sh
# Migracje i hooki są częścią obrazu — wersjonowane razem z kodem (D-02 krok 4).
COPY apps/api/migrations /pb/pb_migrations
COPY apps/api/hooks /pb/pb_hooks
# Seed idempotentny razem z danymi, z których czyta (ROOT = ../../..).
COPY apps/api/seed /app/apps/api/seed
# Import treści przy starcie (ADR-0022) — tylko pliki potrzebne w runtime.
# Katalog source/*.md (14 MB) zostaje w repozytorium; obraz go nie potrzebuje.
COPY apps/api/content/catalog.json \
     apps/api/content/catalog.generated.json \
     apps/api/content/import.mjs \
     apps/api/content/validate.mjs \
     /app/apps/api/content/

# Katalogi robocze PocketBase muszą istnieć także bez montowania wolumenu.
RUN chmod +x /pb/docker-entrypoint.sh /pb/pocketbase \
 && mkdir -p /pb/pb_data /pb/pb_migrations /pb/pb_hooks \
 && chown -R pocketbase:pocketbase /pb /app

ENV TZ=UTC
EXPOSE 8090
# Kontener działa jako użytkownik nieuprzywilejowany (ADR-0009 § 5).
USER pocketbase
# Wolumen danych — nazwa w compose: pb_data (staging: pb_data_staging).
VOLUME /pb/pb_data
HEALTHCHECK --interval=30s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:8090/api/health || exit 1

ENTRYPOINT ["/pb/docker-entrypoint.sh"]
