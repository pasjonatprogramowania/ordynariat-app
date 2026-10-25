# Obraz API — PocketBase 0.40.5 budowany ze źródeł binarki (ADR-0011 § 2).
#
# PocketBase nie ma oficjalnego obrazu Docker. Budujemy własny, żeby:
#   - jednoznacznie ustalić ścieżkę wolumenu (/pb/pb_data) i port (8090),
#   - mieć kontrolę nad łańcuchem dostaw (binarka po wersji + weryfikacja SHA256),
#   - móc ustawić GOMEMLIMIT zgodnie z limitem pamięci kontenera.
#
# Zła suma SHA256 MUSI przerywać build kodem różnym od 0.

# --- etap pobierania -------------------------------------------------------
FROM alpine:3.22 AS download

ARG PB_VERSION=0.40.5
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
FROM alpine:3.22

# wget — healthcheck kontenera; tzdata — strefa czasowa UTC; ca-certificates — SMTP/TLS.
RUN apk add --no-cache ca-certificates tzdata wget \
 && addgroup -S pocketbase \
 && adduser -S -G pocketbase pocketbase

WORKDIR /pb
COPY --from=download /tmp/pb/pocketbase /pb/pocketbase
COPY docker-entrypoint.sh /pb/docker-entrypoint.sh

# Katalogi montowane z repo (migracje/hooki) muszą istnieć w obrazie, żeby
# kontener działał także bez montowania (np. test obrazu, smoke test).
RUN chmod +x /pb/docker-entrypoint.sh /pb/pocketbase \
 && mkdir -p /pb/pb_data /pb/pb_migrations /pb/pb_hooks \
 && chown -R pocketbase:pocketbase /pb

ENV TZ=UTC
EXPOSE 8090
# Kontener działa jako użytkownik nieuprzywilejowany (ADR-0009 § 5).
USER pocketbase
# Wolumen danych — nazwa w compose: pb_data.
VOLUME /pb/pb_data

ENTRYPOINT ["/pb/docker-entrypoint.sh"]
