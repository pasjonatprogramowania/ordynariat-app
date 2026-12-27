#!/usr/bin/env bash
# Ćwiczenie runtime wdrożenia i rollbacku (D-10/D-11) — bez sekretów i bez
# zewnętrznego serwera. Używa PRAWDZIWYCH skryptów deploy.sh / rollback.sh /
# smoke.sh / backup.sh oraz compose stagingowego, ale:
#   - obrazy idą do lokalnego rejestru (registry:2.8.3), nie do ghcr.io,
#   - dane siedzą w katalogu tymczasowym na hoście (bind mount),
#   - projekt compose i porty są inne niż staging (docker-compose.drill.yml).
#
# Wynik: kod 0 = wszystkie kroki zaliczone, 1 = błąd ćwiczenia.
# Logi trafiają do DRILL_LOG_DIR (domyślnie <temp>/logs); przy błędzie katalog
# ćwiczenia zostaje do diagnozy. DRILL_KEEP=1 zachowuje katalog także po sukcesie.
#
# Uruchomienie:
#   bash infra/scripts/verify-deploy-runtime.sh
# Wymaga: docker (daemon), curl, git, sqlite3, flock, timeout, age-keygen
# (deploy wymusza szyfrowany backup).
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BASE_URL="http://localhost:18081"
API_URL="http://localhost:18091"
REGISTRY_PORT="${DRILL_REGISTRY_PORT:-5000}"
REGISTRY="localhost:${REGISTRY_PORT}"
REGISTRY_NAME="ordynariat-drill-registry-${REGISTRY_PORT}"
PROJECT="ordynariat-drill"
OLD_TAG="${DRILL_OLD_TAG:-v0.1.0-drill}"
NEW_TAG="${DRILL_NEW_TAG:-v0.2.0-drill}"
MISSING_TAG="${DRILL_MISSING_TAG:-v9.9.9-drill}"
ADMIN_EMAIL="admin@example.com"
ADMIN_PASSWORD="Drill-haslo-12345"
BASIC_USER="drill"
BASIC_PASS="Drill-staging-12345"
KEEP="${DRILL_KEEP:-0}"

# Katalog roboczy: w WSL pod repo (Docker Desktop współdzieli C:), w CI w /tmp.
if [ -z "${DRILL_DIR:-}" ]; then
  if [[ "$ROOT" == /mnt/[a-z]/* ]]; then
    DRILL_DIR="$ROOT/.drill-work/run-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  else
    DRILL_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ordynariat-drill.XXXXXX")"
  fi
fi
mkdir -p "$DRILL_DIR"
DRILL_DIR="$(cd "$DRILL_DIR" && pwd)"
LOG_DIR="${DRILL_LOG_DIR:-$DRILL_DIR/logs}"
mkdir -p "$LOG_DIR"
LOG_DIR="$(cd "$LOG_DIR" && pwd)"
PB_DATA_DRILL="$DRILL_DIR/pb_data"
BACKUP_DEST="$DRILL_DIR/backups"
ENV_FILE="$DRILL_DIR/.env.staging"
DSTACK_STARTED=0
REGISTRY_STARTED=0

step() { echo; echo "=== $* ==="; }
fail() { echo "DRILL FAIL: $*" >&2; exit 1; }

compose() {
  docker compose --project-name "$PROJECT" --env-file "$ENV_FILE" \
    -f "$ROOT/infra/docker/docker-compose.yml" \
    -f "$ROOT/infra/docker/docker-compose.staging.yml" \
    -f "$ROOT/infra/docker/docker-compose.drill.yml" "$@"
}

cleanup() {
  local rc=$?
  set +e
  if [ "$DSTACK_STARTED" = "1" ]; then
    compose logs --no-color >"$LOG_DIR/compose.log" 2>&1
    compose down --remove-orphans >/dev/null 2>&1
    for v in "${PROJECT}_caddy_data_drill" "${PROJECT}_caddy_config_drill" "${PROJECT}_caddy_logs_drill"; do
      docker volume rm "$v" >/dev/null 2>&1
    done
  fi
  if [ "$REGISTRY_STARTED" = "1" ]; then
    docker logs "$REGISTRY_NAME" >"$LOG_DIR/registry.log" 2>&1
    docker rm -f "$REGISTRY_NAME" >/dev/null 2>&1
  fi
  if [ "$rc" -ne 0 ]; then
    echo "DRILL RESULT: FAIL (kod $rc). Logi: $LOG_DIR" >&2
    exit "$rc"
  fi
  if [ "$KEEP" = "1" ]; then
    echo "Logi ćwiczenia: $LOG_DIR"
  else
    # Katalog zawiera tymczasowe hasła i klucz age — nie zostawiamy go.
    rm -rf "$DRILL_DIR"
  fi
  exit 0
}
trap cleanup EXIT

run_step() {
  # Nazwa kroku + polecenie; log do pliku i na stdout. Zwraca kod polecenia.
  # `|| rc=$?` wyłącza errexit tylko dla tej linii, więc testy negatywne
  # mogą odebrać kod wyjścia, a błędy kroków pozytywnych nadal przerywają bieg.
  local name="$1" rc=0
  shift
  "$@" 2>&1 | tee "$LOG_DIR/${name}.log" || rc=$?
  return "$rc"
}

wait_http() {
  local url="$1" limit="$2" waited=0
  until curl -fsS --max-time 5 -o /dev/null "$url" 2>/dev/null; do
    waited=$((waited + 5))
    if [ "$waited" -ge "$limit" ]; then
      return 1
    fi
    sleep 5
  done
}

current_tag() {
  grep -E '^IMAGE_TAG=' "$ENV_FILE" | tail -n 1 | cut -d= -f2-
}

assert_tag() {
  local expected="$1" got svc image cid
  got="$(current_tag)"
  [ "$got" = "$expected" ] || fail "IMAGE_TAG=${got}, oczekiwano ${expected}"
  # Deploy przełącza wszystkie trzy obrazy — sprawdzamy każdy kontener,
  # nie tylko API, żeby nie przeoczyć starej wersji web/admin.
  for svc in api web admin; do
    cid="$(compose ps -q "$svc")"
    [ -n "$cid" ] || fail "brak uruchomionego kontenera ${svc}"
    image="$(docker inspect "$cid" --format '{{.Config.Image}}')"
    case "$image" in
      *":${expected}") ;;
      *) fail "kontener ${svc} używa ${image}, oczekiwano tagu ${expected}" ;;
    esac
  done
}

run_smoke() {
  local name="$1"
  SMOKE_OTP=1 \
    SMOKE_LIVE_MASS=1 \
    SMOKE_AUTH="${BASIC_USER}:${BASIC_PASS}" \
    bash "$ROOT/infra/scripts/smoke.sh" "$BASE_URL" 2>&1 | tee "$LOG_DIR/smoke-${name}.log"
  grep -q '0 FAIL' "$LOG_DIR/smoke-${name}.log" || fail "smoke ${name} nie jest zielony"
  local passes
  passes="$(grep -c '^PASS:' "$LOG_DIR/smoke-${name}.log" || true)"
  [ "$passes" = "12" ] || fail "smoke ${name}: ${passes} kroków PASS, oczekiwano 12"
}

# --- Wymagania wstępne -----------------------------------------------------
for cmd in docker curl git sqlite3 flock timeout; do
  command -v "$cmd" >/dev/null 2>&1 || fail "brak narzędzia: $cmd"
done
docker info >/dev/null 2>&1 || fail "demon Dockera nie odpowiada"

step "Przygotowuję środowisko ćwiczenia w ${DRILL_DIR}"
mkdir -p "$PB_DATA_DRILL" "$BACKUP_DEST"
# Kontener API działa jako UID 1000; katalog tymczasowy musi być zapisywalny.
chmod 777 "$PB_DATA_DRILL"

PB_VERSION="$(sed -n 's/^PB_VERSION=//p' "$ROOT/.env.example" | head -n 1)"
PB_SHA256="$(sed -n 's/^PB_SHA256=//p' "$ROOT/.env.example" | head -n 1)"
[ -n "$PB_VERSION" ] || fail "brak PB_VERSION w .env.example"
[ -n "$PB_SHA256" ] || fail "brak PB_SHA256 w .env.example"

BASIC_HASH="$(docker run --rm caddy:2.11.9-alpine caddy hash-password --plaintext "$BASIC_PASS")"
[ -n "$BASIC_HASH" ] || fail "nie udało się wygenerować hasha Basic Auth"

if command -v age-keygen >/dev/null 2>&1; then
  age-keygen -o "$DRILL_DIR/age-key.txt" >/dev/null 2>&1
  age-keygen -y "$DRILL_DIR/age-key.txt" >"$DRILL_DIR/age-recipient.txt"
  ENCRYPTED_BACKUP=1
else
  fail "brak age-keygen — deploy wymaga szyfrowanego backupu (S-08)"
fi

# Środowisko jak staging, ale z lokalnym rejestrem i katalogiem danych z hosta.
cat >"$ENV_FILE" <<EOF
# Plik tymczasowy ćwiczenia runtime — usuwany po zakończeniu.
APP_ADDRESS=http://localhost
APP_DOMAIN=localhost
IMAGE_REGISTRY=$REGISTRY
IMAGE_TAG=$OLD_TAG
APP_ENV=staging
TZ=UTC
PB_VERSION=$PB_VERSION
PB_SHA256=$PB_SHA256
PB_ADMIN_EMAIL=$ADMIN_EMAIL
PB_ADMIN_PASSWORD='$ADMIN_PASSWORD'
PB_ENCRYPTION_KEY=
SEED_ON_START=false
VITE_PB_URL=$BASE_URL
CADDY_EMAIL=admin@example.com
STAGING_BASIC_AUTH_USER=$BASIC_USER
STAGING_BASIC_AUTH_HASH='$BASIC_HASH'
DRILL_PB_DATA_DIR='$PB_DATA_DRILL'
# Transmisja mszy (ADR-0105) w ćwiczeniu: wartości testowe, nie sekrety.
LIVE_MASS_SECRET='drill-live-mass-secret-0123456789abcdef'
ICECAST_SOURCE_PASSWORD='drill-source-not-a-secret'
ICECAST_RELAY_PASSWORD='drill-relay-not-a-secret'
ICECAST_ADMIN_PASSWORD='drill-admin-not-a-secret'
EOF
chmod 600 "$ENV_FILE"

DRILL_ENV=(
  "DEPLOY_ENV=staging"
  "ENV_FILE=$ENV_FILE"
  "BASE_URL=$BASE_URL"
  "IMAGE_REGISTRY=$REGISTRY"
  "COMPOSE_PROJECT_NAME=$PROJECT"
  "COMPOSE_EXTRA_FILE=$ROOT/infra/docker/docker-compose.drill.yml"
  "PB_DATA_DIR=$PB_DATA_DRILL"
  "PB_URL=$API_URL"
  "PB_ADMIN_EMAIL=$ADMIN_EMAIL"
  "PB_ADMIN_PASSWORD=$ADMIN_PASSWORD"
  "BACKUP_DEST=$BACKUP_DEST"
  "BACKUP_LOG=$DRILL_DIR/backup.log"
  "BACKUP_AGE_RECIPIENT=$DRILL_DIR/age-recipient.txt"
  "ROLLBACK_LOG=$DRILL_DIR/rollback-register.log"
  "SMOKE_AUTH=${BASIC_USER}:${BASIC_PASS}"
  # Drążek sprawdza też kroki transmisji mszy (Icecast w stosie ćwiczenia).
  "SMOKE_LIVE_MASS=1"
  # Ćwiczenie ma lokalny rejestr; nie czekaj 10 min, jeśli coś jest nie tak.
  "IMAGE_WAIT_SECONDS=120"
  "TZ=UTC"
)

# --- Rejestr lokalny ------------------------------------------------------
step "Uruchamiam lokalny rejestr obrazów na ${REGISTRY}"
docker rm -f "$REGISTRY_NAME" >/dev/null 2>&1 || true
docker run -d --name "$REGISTRY_NAME" \
  -p "127.0.0.1:${REGISTRY_PORT}:5000" registry:2.8.3 >/dev/null
REGISTRY_STARTED=1
for i in $(seq 1 30); do
  if curl -fsS "http://localhost:${REGISTRY_PORT}/v2/" >/dev/null 2>&1; then
    break
  fi
  [ "$i" -eq 30 ] && fail "rejestr ${REGISTRY} nie odpowiedział w 30 s"
  sleep 1
done

# --- Build i publikacja ---------------------------------------------------
step "Buduję obrazy z bieżącego commita (to może potrwać kilka minut)"
run_step build docker compose --env-file "$ENV_FILE" \
  -f "$ROOT/infra/docker/docker-compose.yml" \
  -f "$ROOT/infra/docker/docker-compose.override.yml" \
  build api web admin push-worker media-worker \
  || fail "build obrazów nie powiódł się"

step "Publikuję obrazy w lokalnym rejestrze (${OLD_TAG} i ${NEW_TAG})"
# Oba tagi pochodzą z tego samego builda: ćwiczenie sprawdza procedurę
# przełączania wersji, nie różnicę zawartości aplikacji.
for obraz in api web admin push-worker media-worker; do
  for tag in "$OLD_TAG" "$NEW_TAG"; do
    docker tag "ordynariat-${obraz}:local" "${REGISTRY}/ordynariat-${obraz}:${tag}"
    docker push "${REGISTRY}/ordynariat-${obraz}:${tag}" >/dev/null
  done
done

# --- Stos początkowy ------------------------------------------------------
step "Startuję stos stagingowy na ${OLD_TAG}"
DSTACK_STARTED=1
compose up -d 2>&1 | tee "$LOG_DIR/up-initial.log"
wait_http "${BASE_URL}/healthz" 180 || fail "brak /healthz po starcie stosu"
wait_http "${API_URL}/api/health" 120 || fail "brak /api/health po starcie stosu"
compose logs --no-color api >"$LOG_DIR/api-initial.log" 2>&1
grep -q 'migracje zastosowane' "$LOG_DIR/api-initial.log" \
  || fail "log API nie potwierdza zastosowania migracji"
assert_tag "$OLD_TAG"
run_smoke initial

# --- Deploy ---------------------------------------------------------------
step "Deploy: ${OLD_TAG} -> ${NEW_TAG}"
run_step deploy env "${DRILL_ENV[@]}" \
  bash "$ROOT/infra/scripts/deploy.sh" "$NEW_TAG" \
  || fail "deploy.sh zakończył się błędem"
assert_tag "$NEW_TAG"
grep -q 'backup: OK' "$LOG_DIR/deploy.log" || fail "deploy nie potwierdził backupu"
grep -q 'smoke test: OK' "$LOG_DIR/deploy.log" || fail "deploy nie potwierdził smoke testu"
if [ "$ENCRYPTED_BACKUP" = "1" ]; then
  # -print -quit zamiast | grep -q: grep kończy potok wcześnie, a przy
  # pipefail find dostawał SIGPIPE i test fałszywie padał przy wielu plikach.
  [ -n "$(find "$BACKUP_DEST" -maxdepth 1 -name '*.tar.gz.age' -print -quit)" ] \
    || fail "brak zaszyfrowanego archiwum backupu"
fi
compose logs --no-color api >"$LOG_DIR/api-after-deploy.log" 2>&1
grep -q 'migracje zastosowane' "$LOG_DIR/api-after-deploy.log" \
  || fail "API po deployu nie potwierdza migracji"

# --- Rollback -------------------------------------------------------------
step "Rollback: ${NEW_TAG} -> ${OLD_TAG}"
run_step rollback env "${DRILL_ENV[@]}" \
  bash "$ROOT/infra/scripts/rollback.sh" "$OLD_TAG" --reason "drill runtime" \
  || fail "rollback.sh zakończył się błędem"
assert_tag "$OLD_TAG"
grep -q '^ROLLBACK|' "$LOG_DIR/rollback.log" || fail "brak wpisu ROLLBACK| w logu"
grep -q 'rollback finished' "$LOG_DIR/rollback.log" || fail "brak potwierdzenia rollbacku"

# --- Testy negatywne ------------------------------------------------------
step "Test negatywny: rollback do nieistniejącego tagu (${MISSING_TAG})"
set +e
run_step rollback-missing env "${DRILL_ENV[@]}" \
  bash "$ROOT/infra/scripts/rollback.sh" "$MISSING_TAG" --reason "negative drill"
RC=$?
set -e
[ "$RC" -eq 2 ] || fail "oczekiwano kodu 2, otrzymano ${RC}"
assert_tag "$OLD_TAG"

step "Test negatywny: deploy bez backupu (pusty PB_DATA_DIR)"
mkdir -p "$DRILL_DIR/empty-pb-data"
set +e
run_step deploy-no-backup env "${DRILL_ENV[@]}" \
  "PB_DATA_DIR=$DRILL_DIR/empty-pb-data" \
  bash "$ROOT/infra/scripts/deploy.sh" "$NEW_TAG"
RC=$?
set -e
[ "$RC" -eq 2 ] || fail "oczekiwano kodu 2, otrzymano ${RC}"
grep -q 'backup' "$LOG_DIR/deploy-no-backup.log" || fail "brak informacji o backupie w logu"
assert_tag "$OLD_TAG"

# --- Rollback bez rejestru ------------------------------------------------
step "Rollback bez rejestru: ${OLD_TAG} -> ${NEW_TAG}"
docker stop "$REGISTRY_NAME" >/dev/null
if curl -fsS --max-time 2 "http://localhost:${REGISTRY_PORT}/v2/" >/dev/null 2>&1; then
  fail "rejestr ${REGISTRY} nadal odpowiada po zatrzymaniu"
fi
run_step rollback-offline env "${DRILL_ENV[@]}" \
  bash "$ROOT/infra/scripts/rollback.sh" "$NEW_TAG" --reason "drill offline registry" \
  || fail "rollback.sh bez rejestru zakończył się błędem"
assert_tag "$NEW_TAG"
grep -q 'docker compose pull: pominięto' "$LOG_DIR/rollback-offline.log" \
  || fail "rollback bez rejestru nie pominął docker compose pull"
if grep -q 'docker compose pull: start' "$LOG_DIR/rollback-offline.log"; then
  fail "rollback bez rejestru uruchomił docker compose pull"
fi
grep -q 'smoke test: OK' "$LOG_DIR/rollback-offline.log" \
  || fail "rollback bez rejestru nie potwierdził smoke testu"
grep -q '^ROLLBACK|' "$LOG_DIR/rollback-offline.log" \
  || fail "brak wpisu ROLLBACK| w logu rollback-offline"
grep -q 'rollback finished' "$LOG_DIR/rollback-offline.log" \
  || fail "brak potwierdzenia rollbacku bez rejestru"

# --- Higiena sekretów -----------------------------------------------------
step "Sprawdzam, czy logi nie zawierają sekretów"
if grep -R -F -q -e "$ADMIN_PASSWORD" -e "$BASIC_PASS" -e "AGE-SECRET-KEY-" "$LOG_DIR"; then
  fail "log ćwiczenia zawiera sekret"
fi

# --- Podsumowanie ---------------------------------------------------------
ARCHIVES="$(find "$BACKUP_DEST" -maxdepth 1 -name '*.tar.gz.age' | wc -l | tr -d ' ')"
# W worktree WSL plik .git może wskazywać ścieżkę Windows; wtedy podaj
# commit przez DRILL_COMMIT (roboty CI mają zwykłe repozytorium).
COMMIT="${DRILL_COMMIT:-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || true)}"
[ -n "$COMMIT" ] || COMMIT="unknown"
{
  echo "DRILL RESULT: PASS"
  echo "data: $(date -u +%FT%TZ)"
  echo "commit: ${COMMIT}"
  echo "stos początkowy: ${OLD_TAG} (smoke 12/12)"
  echo "deploy: ${OLD_TAG} -> ${NEW_TAG} (backup OK, smoke 12/12)"
  echo "rollback: ${NEW_TAG} -> ${OLD_TAG} (smoke 12/12, wpis ROLLBACK|)"
  echo "rollback bez rejestru: ${OLD_TAG} -> ${NEW_TAG} (pull pominięty, smoke 12/12)"
  echo "backup age: ${ARCHIVES} archiwum(a)"
  echo "test negatywny rollback: exit 2, wersja bez zmian"
  echo "test negatywny deploy: exit 2, wersja bez zmian"
  echo "sekrety w logach: brak"
} | tee "$LOG_DIR/summary.txt"
