#!/usr/bin/env bash
# Wdrożenie na serwerze: backup -> pull -> up -d -> healthcheck -> smoke.
# Użycie: ./infra/scripts/deploy.sh <tag>
# Kody wyjścia: 0 sukces, 1 błąd wdrożenia (po rollbacku), 2 brak backupu.
# Wymaga pliku .env w katalogu głównym repo (klucz IMAGE_TAG).
# Nie loguje zawartości .env — tylko sam tag.
set -euo pipefail

# Katalog główny repo = dwa poziomy powyżej tego skryptu.
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${ROOT}/.env"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
BASE_URL="${BASE_URL:-http://localhost:8080}"

# Plik compose zależny od środowiska (staging dokłada nadpisania).
if [ "$DEPLOY_ENV" = "staging" ]; then
  COMPOSE_FILES="-f ${ROOT}/infra/docker/docker-compose.yml -f ${ROOT}/infra/docker/docker-compose.staging.yml"
else
  COMPOSE_FILES="-f ${ROOT}/infra/docker/docker-compose.yml"
fi

# Log z czasem każdego kroku; drugi argument nie jest wypisywany wprost,
# żeby nie wyciekły sekrety (logujemy tylko opis + tag).
log_step() {
  echo "[$(date -u +%FT%TZ)] $1"
}

if [ "$#" -ne 1 ] || [ -z "${1:-}" ]; then
  echo "BŁĄD: użycie: $0 <tag> (np. $0 v1.2.0)" >&2
  exit 1
fi
NEW_TAG="$1"

# (a) Odczytaj poprzedni IMAGE_TAG — rollback potrzebuje go przy błędzie.
if [ ! -f "$ENV_FILE" ]; then
  echo "BŁĄD: brak pliku .env w ${ROOT} — nie wiadomo, jaka wersja działa." >&2
  exit 1
fi
PREV_TAG="$(grep -E '^IMAGE_TAG=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)"
if [ -z "$PREV_TAG" ]; then
  echo "BŁĄD: brak klucza IMAGE_TAG w .env." >&2
  exit 1
fi
log_step "deploy start: ${PREV_TAG} -> ${NEW_TAG} (env=${DEPLOY_ENV})"

# (b) Backup — bez udanego backupu wdrożenie nie startuje (exit 2).
BACKUP_SCRIPT="${ROOT}/infra/scripts/backup.sh"
if [ -x "$BACKUP_SCRIPT" ]; then
  log_step "backup: start"
  if ! "$BACKUP_SCRIPT"; then
    echo "BŁĄD: backup nie powiódł się — wdrożenie przerwane, wersja niezmieniona." >&2
    exit 2
  fi
  log_step "backup: OK"
else
  echo "BŁĄD: brak wykonywalnego infra/scripts/backup.sh — bez backupu nie ma wdrożenia." >&2
  exit 2
fi

# Atomowa zmiana tagu: plik tymczasowy + mv, uprawnienia 600.
set_image_tag() {
  local tag="$1"
  local tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  if grep -qE '^IMAGE_TAG=' "$ENV_FILE"; then
    sed -E "s|^IMAGE_TAG=.*|IMAGE_TAG=${tag}|" "$ENV_FILE" > "$tmp"
  else
    cat "$ENV_FILE" > "$tmp"
    printf 'IMAGE_TAG=%s\n' "$tag" >> "$tmp"
  fi
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# Release i deploy startują na tym samym tagu, więc obraz może jeszcze nie
# istnieć w ghcr.io. Czekamy na wszystkie trzy obrazy (maks. 10 min), zamiast
# wywalać wdrożenie wyścigiem workflowów. Wymaga `docker login ghcr.io`.
wait_for_images() {
  local waited=0
  local obraz
  for obraz in api web admin; do
    until docker manifest inspect "ghcr.io/pasjonatprogramowania/ordynariat-${obraz}:${NEW_TAG}" >/dev/null 2>&1; do
      waited=$((waited + 15))
      if [ "$waited" -ge 600 ]; then
        echo "BŁĄD: obraz ${obraz}:${NEW_TAG} nie pojawił się w ghcr.io w 600 s (brak logowania?)." >&2
        return 1
      fi
      sleep 15
    done
  done
  log_step "obrazy ${NEW_TAG} dostępne w ghcr.io"
}

# Wspólna procedura podnoszenia stacku + czekania na healthchecki (maks. 120 s).
bring_up() {
  log_step "docker compose pull: start"
  # shellcheck disable=SC2086
  timeout 120 docker compose --env-file "$ENV_FILE" $COMPOSE_FILES pull
  log_step "docker compose pull: OK"
  log_step "docker compose up -d: start"
  # shellcheck disable=SC2086
  timeout 120 docker compose --env-file "$ENV_FILE" $COMPOSE_FILES up -d
  log_step "docker compose up -d: OK"
  log_step "healthcheck: czekam maks. 120 s na ${BASE_URL}/healthz"
  local waited=0
  until curl -fsS --max-time 10 -o /dev/null "${BASE_URL}/healthz" 2>/dev/null; do
    waited=$((waited + 5))
    if [ "$waited" -ge 120 ]; then
      echo "BŁĄD: healthcheck nie przeszedł w 120 s." >&2
      return 1
    fi
    sleep 5
  done
  log_step "healthcheck: OK po ~${waited} s"
}

# Funkcja rollbacku przy błędzie — przywraca poprzedni tag i podnosi stack.
do_rollback() {
  echo "rollback started: przywracam IMAGE_TAG=${PREV_TAG}" >&2
  set_image_tag "$PREV_TAG"
  bring_up || echo "OSTRZEŻENIE: podniesienie poprzedniej wersji też wymaga sprawdzenia ręcznego." >&2
  bash "${ROOT}/infra/scripts/smoke.sh" "$BASE_URL" || true
  echo "rollback finished"
}

# (c)-(f) Ustaw tag, poczekaj na obrazy, podnieś stack, poczekaj na healthchecki.
set_image_tag "$NEW_TAG"
log_step "IMAGE_TAG ustawiony na ${NEW_TAG}"
if ! wait_for_images || ! bring_up; then
  do_rollback
  exit 1
fi

# (g) Smoke test po wdrożeniu.
log_step "smoke test: start"
if ! bash "${ROOT}/infra/scripts/smoke.sh" "$BASE_URL"; then
  log_step "smoke test: FAIL"
  # (h) Błąd — przywróć poprzedni tag, podnieś, ponów smoke.
  do_rollback
  exit 1
fi
log_step "smoke test: OK"
log_step "deploy finished: ${NEW_TAG} działa"
