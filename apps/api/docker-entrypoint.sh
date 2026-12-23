#!/bin/sh
# Entrypoint kontenera API (PocketBase 0.40.5, D-02 / D-14).
# Kolejność: konto superadministratora -> migracje -> seed (opcjonalny)
# -> import treści na tymczasowym API -> serve.
# Przy błędzie migracji, seeda albo importu treści start kończy się kodem
# różnym od 0 (nie serwujemy aplikacji na niespójnych danych).
# Nie wypisujemy haseł ani kodów OTP.
set -eu

# (0) Twarda walidacja sekretów. Puste lub deweloperskie wartości w produkcji
# oznaczają odwracalne hasze IP albo jawny SMTP w bazie - lepiej nie wystartować.
APP_ENV_NORM=$(printf '%s' "${APP_ENV:-production}" | tr '[:upper:]' '[:lower:]')
# S-01: profil produkcyjny (compose bazowy) nie może wystartować z APP_ENV
# innym niż production. Nakładki lokalne/staging/drill ustawiają DEPLOY_PROFILE.
DEPLOY_PROFILE_NORM=$(printf '%s' "${DEPLOY_PROFILE:-production}" | tr '[:upper:]' '[:lower:]')
if [ "$DEPLOY_PROFILE_NORM" = "production" ] && [ "$APP_ENV_NORM" != "production" ]; then
    echo "[entrypoint] BŁĄD: profil produkcyjny wymaga APP_ENV=production (jest: ${APP_ENV:-brak})." >&2
    exit 1
fi
if [ -n "${PB_ENCRYPTION_KEY:-}" ] && [ ${#PB_ENCRYPTION_KEY} -ne 32 ]; then
    echo "[entrypoint] BŁĄD: PB_ENCRYPTION_KEY musi mieć dokładnie 32 znaki." >&2
    exit 1
fi
# ADR-0120: klucz główny automatycznego odzyskiwania czatu. Brak zmiennej = funkcja
# wyłączona, więc nie przerywamy startu; w produkcji ostrzegamy (#814).
# Długość liczymy bez białych znaków na brzegach, tak samo jak hook.
chat_kek=$(printf '%s' "${CHAT_E2EE_KEK_V1:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
if [ -n "$chat_kek" ] && [ ${#chat_kek} -lt 32 ]; then
    echo "[entrypoint] BŁĄD: CHAT_E2EE_KEK_V1 musi mieć co najmniej 32 znaki." >&2
    exit 1
fi
if [ "$APP_ENV_NORM" = "production" ] && [ -z "$chat_kek" ]; then
    echo "[entrypoint] UWAGA: brak CHAT_E2EE_KEK_V1 - automatyczne odzyskiwanie czatu jest wyłączone." >&2
fi
if [ "$APP_ENV_NORM" = "production" ]; then
    for var in PB_ENCRYPTION_KEY CONSENT_IP_PEPPER OTP_IP_SALT MAIL_FROM PB_ADMIN_PASSWORD; do
        eval "value=\${$var:-}"
        if [ -z "$value" ]; then
            echo "[entrypoint] BŁĄD: $var jest wymagane w produkcji." >&2
            exit 1
        fi
        case "$value" in
            *zmien-mnie*|ordynariat-dev-pepper|changeme|password)
                echo "[entrypoint] BŁĄD: $var zawiera wartość deweloperską." >&2
                exit 1
                ;;
        esac
    done
    # #402: hasło superadmina ma min. 16 znaków i nie może być adresem e-mail.
    if [ "${#PB_ADMIN_PASSWORD}" -lt 16 ]; then
        echo "[entrypoint] BŁĄD: PB_ADMIN_PASSWORD musi mieć co najmniej 16 znaków." >&2
        exit 1
    fi
    if [ "$PB_ADMIN_PASSWORD" = "${PB_ADMIN_EMAIL:-}" ]; then
        echo "[entrypoint] BŁĄD: PB_ADMIN_PASSWORD nie może być takie samo jak PB_ADMIN_EMAIL." >&2
        exit 1
    fi
    case "${MAIL_FROM:-}" in
        *@example.com|*@example.org)
            echo "[entrypoint] BŁĄD: MAIL_FROM nie może używać domeny example.com/example.org." >&2
            exit 1
            ;;
    esac
fi

# (0b) CORS API (#258). PocketBase bez --origins odpowiada `*`. W produkcji
# dozwolony jest tylko publiczny adres aplikacji (same-origin za Caddy) oraz
# origin WebView Cordovy w release (ADR-0032, src-cordova/config.xml).
# Środowiska dev (development/local/test) zostają bez zmian.
CORDOVA_ORIGIN=https://localhost

# Wypisuje origin (schemat://host[:port]) z APP_ADDRESS. Bez schematu: https.
# Zwraca niezerowy kod dla pustego lub nieobsługiwanego adresu.
app_origin() {
    case "${APP_ADDRESS:-}" in
        *://*) scheme=${APP_ADDRESS%%://*}; rest=${APP_ADDRESS#*://} ;;
        "") return 1 ;;
        *) scheme=https; rest=$APP_ADDRESS ;;
    esac
    case "$scheme" in
        http|https) ;;
        *) return 1 ;;
    esac
    host=${rest%%/*}
    [ -n "$host" ] || return 1
    printf '%s://%s\n' "$scheme" "$host"
}

CORS_FLAG=""
case "$APP_ENV_NORM" in
    development|local|test) ;;
    *)
        if ! APP_ORIGIN=$(app_origin); then
            echo "[entrypoint] BŁĄD: nie da się wyliczyć originu z APP_ADDRESS='${APP_ADDRESS:-}' (oczekiwano https://domena)." >&2
            exit 1
        fi
        CORS_FLAG="--origins=$APP_ORIGIN,$CORDOVA_ORIGIN"
        echo "[entrypoint] CORS: PocketBase $CORS_FLAG"
        ;;
esac

PB_BIN=/pb/pocketbase
DATA_DIR=/pb/pb_data
MIGRATIONS_DIR=/pb/pb_migrations
HOOKS_DIR=/pb/pb_hooks
TEMP_PID=

# (a) Konto superadministratora - wyłącznie przy komplecie danych.
# Jednostronne ustawienie to czytelny błąd i stop (nigdy konto z pustym hasłem).
if [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -z "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] BŁĄD: ustawiono PB_ADMIN_EMAIL bez PB_ADMIN_PASSWORD - przerywam." >&2
    exit 1
fi
if [ -z "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] BŁĄD: ustawiono PB_ADMIN_PASSWORD bez PB_ADMIN_EMAIL - przerywam." >&2
    exit 1
fi
if [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] zakładanie konta superadministratora..."
    "$PB_BIN" superuser upsert --encryptionEnv=PB_ENCRYPTION_KEY "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD"
fi

# (b) Migracje przed serve. Liczba plików do porównania z logiem po wdrożeniu.
COUNT=$(find "$MIGRATIONS_DIR" -name '*.js' | wc -l)
echo "[entrypoint] migracje: plików w obrazie: $COUNT - stosowanie..."
"$PB_BIN" migrate up --dir="$DATA_DIR" --migrationsDir="$MIGRATIONS_DIR" --encryptionEnv=PB_ENCRYPTION_KEY
echo "[entrypoint] migracje zastosowane."

TEMP_PORT=8091
TEMP_URL="http://127.0.0.1:$TEMP_PORT"
SERVE_COMMON="--dir=$DATA_DIR --migrationsDir=$MIGRATIONS_DIR --hooksDir=$HOOKS_DIR --encryptionEnv=PB_ENCRYPTION_KEY $CORS_FLAG"
# Tymczasowy serwer działa wyłącznie na loopback:8091, żeby Caddy, media-worker
# i healthcheck nie widziały portu 8090 przed końcem seeda i importu treści.
TEMP_SERVE_ARGS="serve --http=127.0.0.1:$TEMP_PORT $SERVE_COMMON"
SERVE_ARGS="serve --http=0.0.0.0:8090 $SERVE_COMMON"

# (c) Tymczasowe API dla seeda i importu treści.
start_temp_server() {
    # shellcheck disable=SC2086
    $PB_BIN $TEMP_SERVE_ARGS &
    TEMP_PID=$!
    trap 'stop_temp_server' TERM INT
}

wait_for_health() {
    i=0
    while [ "$i" -lt 60 ]; do
        if wget -qO- "$TEMP_URL/api/health" >/dev/null 2>&1; then
            return 0
        fi
        sleep 1
        i=$((i + 1))
    done
    return 1
}

stop_temp_server() {
    if [ -n "${TEMP_PID:-}" ]; then
        kill "$TEMP_PID" 2>/dev/null || true
        wait "$TEMP_PID" 2>/dev/null || true
        TEMP_PID=
    fi
    trap - TERM INT
}

echo "[entrypoint] start tymczasowego API (seed i import treści)..."
start_temp_server
if ! wait_for_health; then
    echo "[entrypoint] BŁĄD: API nie wstało w 60 s - przerywam seed i import treści." >&2
    stop_temp_server
    exit 1
fi

# (d0) Konta techniczne workerów (S-09, ADR-0069). Workery nie są superuserami;
# push_worker (PB_WORKER_*) i media_worker (PB_MEDIA_WORKER_*) mają własne kolekcje auth.
# Zmiana hasła w .env + restart API rotuje poświadczenie. Brak zmiennych = funkcja wyłączona.
if [ -n "${PB_WORKER_EMAIL:-}" ] || [ -n "${PB_WORKER_PASSWORD:-}" ] || [ -n "${PB_MEDIA_WORKER_EMAIL:-}" ] || [ -n "${PB_MEDIA_WORKER_PASSWORD:-}" ]; then
    echo "[entrypoint] konta techniczne workerów..."
    if PB_URL="$TEMP_URL" node /app/apps/api/seed/worker.mjs; then
        echo "[entrypoint] konto workera gotowe."
    else
        STATUS=$?
        echo "[entrypoint] BŁĄD: konto workera nie zostało założone (kod $STATUS) - przerywam start." >&2
        stop_temp_server
        exit 1
    fi
fi

# (d) Seed startowy tylko poza produkcją (staging/dev, SEED_ON_START=true).
# Seed musi poprzedzać import treści: tworzy pielgrzymkę demo, do której
# importer dokłada pieśni i modlitwy przy pierwszym starcie.
if [ "${SEED_ON_START:-false}" = "true" ]; then
    echo "[entrypoint] seed: node /app/apps/api/seed/seed.mjs"
    if PB_URL="$TEMP_URL" node /app/apps/api/seed/seed.mjs; then
        echo "[entrypoint] seed zakończony."
    else
        STATUS=$?
        echo "[entrypoint] BŁĄD: seed nieudany (kod $STATUS) - przerywam start." >&2
        stop_temp_server
        exit 1
    fi
    echo "[entrypoint] seed pielgrzymek: node /app/apps/api/seed/seed-pilgrimages.mjs"
    if PB_URL="$TEMP_URL" node /app/apps/api/seed/seed-pilgrimages.mjs; then
        echo "[entrypoint] seed pielgrzymek zakończony."
    else
        STATUS=$?
        echo "[entrypoint] BŁĄD: seed pielgrzymek nieudany (kod $STATUS) - przerywam start." >&2
        stop_temp_server
        exit 1
    fi
fi

# (e) Import treści przy KAŻDYM starcie (ADR-0022), niezależnie od SEED_ON_START.
# Bez PB_ADMIN_EMAIL/PASSWORD importer kończy się ostrzeżeniem i kodem 0 -
# kontener produkcyjny wymaga tych zmiennych, więc nie dublujemy tu strażnika.
echo "[entrypoint] import treści: node /app/apps/api/content/import.mjs"
if PB_URL="$TEMP_URL" node /app/apps/api/content/import.mjs; then
    echo "[entrypoint] import treści zakończony."
else
    STATUS=$?
    echo "[entrypoint] BŁĄD: import treści nieudany (kod $STATUS) - przerywam start." >&2
    stop_temp_server
    exit 1
fi

stop_temp_server

# (f) Docelowy proces (PID 1) - exec, żeby sygnały z Dockera trafiały do PocketBase.
echo "[entrypoint] start API na 0.0.0.0:8090"
# shellcheck disable=SC2086
exec $PB_BIN $SERVE_ARGS
