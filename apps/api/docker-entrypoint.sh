#!/bin/sh
# Entrypoint kontenera API (PocketBase 0.40.5, D-02 / D-14).
# Kolejność: konto superadministratora -> migracje -> (opcjonalny seed) -> serve.
# Przy błędzie migracji start kończy się kodem różnym od 0 (nie serwujemy
# aplikacji na niespójnym schemacie). Nie wypisujemy haseł ani kodów OTP.
set -eu

PB_BIN=/pb/pocketbase
DATA_DIR=/pb/pb_data
MIGRATIONS_DIR=/pb/pb_migrations
HOOKS_DIR=/pb/pb_hooks

# (a) Konto superadministratora — wyłącznie przy komplecie danych.
# Jednostronne ustawienie to czytelny błąd i stop (nigdy konto z pustym hasłem).
if [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -z "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] BŁĄD: ustawiono PB_ADMIN_EMAIL bez PB_ADMIN_PASSWORD — przerywam." >&2
    exit 1
fi
if [ -z "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] BŁĄD: ustawiono PB_ADMIN_PASSWORD bez PB_ADMIN_EMAIL — przerywam." >&2
    exit 1
fi
if [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] zakładanie konta superadministratora..."
    "$PB_BIN" superuser upsert --encryptionEnv=PB_ENCRYPTION_KEY "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD"
fi

# (b) Migracje przed serve. Liczba plików do porównania z logiem po wdrożeniu.
COUNT=$(find "$MIGRATIONS_DIR" -name '*.js' | wc -l)
echo "[entrypoint] migracje: plików w obrazie: $COUNT — stosowanie..."
"$PB_BIN" migrate up --dir="$DATA_DIR" --migrationsDir="$MIGRATIONS_DIR" --encryptionEnv=PB_ENCRYPTION_KEY
echo "[entrypoint] migracje zastosowane."

SERVE_ARGS="serve --http=0.0.0.0:8090 --dir=$DATA_DIR --migrationsDir=$MIGRATIONS_DIR --hooksDir=$HOOKS_DIR --encryptionEnv=PB_ENCRYPTION_KEY"

# (c) Seed startowy tylko poza produkcją (staging/dev, SEED_ON_START=true).
if [ "${SEED_ON_START:-false}" = "true" ]; then
    echo "[entrypoint] start tymczasowego API do seeda..."
    # shellcheck disable=SC2086
    $PB_BIN $SERVE_ARGS &
    CHILD=$!
    trap 'kill -TERM "$CHILD" 2>/dev/null' TERM INT
    i=0
    while [ "$i" -lt 60 ]; do
        if wget -qO- http://127.0.0.1:8090/api/health >/dev/null 2>&1; then
            break
        fi
        sleep 1
        i=$((i + 1))
    done
    if ! wget -qO- http://127.0.0.1:8090/api/health >/dev/null 2>&1; then
        echo "[entrypoint] BŁĄD: API nie wstało w 60 s — przerywam seed." >&2
        kill "$CHILD" 2>/dev/null || true
        exit 1
    fi
    echo "[entrypoint] seed: node /app/apps/api/seed/seed.mjs"
    if node /app/apps/api/seed/seed.mjs; then
        echo "[entrypoint] seed zakończony — przełączam na docelowy serve."
        kill "$CHILD" 2>/dev/null || true
        wait "$CHILD" 2>/dev/null || true
    else
        STATUS=$?
        echo "[entrypoint] BŁĄD: seed nieudany (kod $STATUS) — przerywam start." >&2
        kill "$CHILD" 2>/dev/null || true
        wait "$CHILD" 2>/dev/null || true
        exit 1
    fi
    trap - TERM INT
fi

# (d) Docelowy proces (PID 1) — exec, żeby sygnały z Dockera trafiały do PocketBase.
echo "[entrypoint] start API na 0.0.0.0:8090"
# shellcheck disable=SC2086
exec $PB_BIN $SERVE_ARGS
