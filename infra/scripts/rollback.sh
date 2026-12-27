#!/usr/bin/env bash
# Rollback do wskazanego tagu obrazu: zmiana IMAGE_TAG + up -d + smoke.
# Użycie: TAG=<tag> ./infra/scripts/rollback.sh [--reason "opis"]
#       albo ./infra/scripts/rollback.sh <tag> [--reason "opis"]
# Kody: 0 sukces, 1 niepowodzenie (przywrócono tag sprzed rollbacku), 2 brak obrazu.
# Rejestru w docs/architecture/operacje.md NIE edytujemy automatycznie —
# skrypt wypisuje linię ROLLBACK|... do wklejenia przez człowieka.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=lib/image-tag.sh
. "${ROOT}/infra/scripts/lib/image-tag.sh"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
if [ -n "${ENV_FILE:-}" ]; then
  case "$ENV_FILE" in
    /*) ;;
    *) ENV_FILE="${ROOT}/${ENV_FILE}" ;;
  esac
elif [ "$DEPLOY_ENV" = "staging" ]; then
  ENV_FILE="${ROOT}/.env.staging"
else
  ENV_FILE="${ROOT}/.env"
fi
if [ "$DEPLOY_ENV" = "staging" ]; then
  BASE_URL="${BASE_URL:-http://localhost:8081}"
else
  BASE_URL="${BASE_URL:-http://localhost:8080}"
fi
IMAGE_REGISTRY="${IMAGE_REGISTRY:-ghcr.io/pasjonatprogramowania}"

COMPOSE_FILES=(-f "${ROOT}/infra/docker/docker-compose.yml")
if [ "$DEPLOY_ENV" = "staging" ]; then
  COMPOSE_FILES+=(-f "${ROOT}/infra/docker/docker-compose.staging.yml")
fi
# Dodatkowa nakładka (ćwiczenie runtime); wyłącznie testowa.
if [ -n "${COMPOSE_EXTRA_FILE:-}" ]; then
  COMPOSE_FILES+=(-f "${COMPOSE_EXTRA_FILE}")
fi

log_step() {
  echo "[$(date -u +%FT%TZ)] $1"
}

TARGET_TAG=""
REASON=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --reason)
      REASON="${2:-}"
      shift 2
      ;;
    -*)
      echo "BŁĄD: nieznany argument: $1" >&2
      exit 1
      ;;
    *)
      if [ -n "$TARGET_TAG" ]; then
        echo "BŁĄD: użycie: TAG=<tag> $0 [--reason \"opis\"]" >&2
        exit 1
      fi
      TARGET_TAG="$1"
      shift
      ;;
  esac
done
# Tag z argumentu ma pierwszeństwo; w przeciwnym razie env TAG.
TARGET_TAG="${TARGET_TAG:-${TAG:-}}"
if [ -z "$TARGET_TAG" ]; then
  echo "BŁĄD: użycie: TAG=<tag> $0 [--reason \"opis\"]" >&2
  exit 1
fi
if ! valid_image_tag "$TARGET_TAG"; then
  echo "BŁĄD: niepoprawny tag '${TARGET_TAG}' — dozwolone: vX.Y.Z[-suffix] albo sha-<7..40 hex>." >&2
  exit 1
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "BŁĄD: brak pliku .env w ${ROOT}." >&2
  exit 1
fi
CURRENT_TAG="$(grep -E '^IMAGE_TAG=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)"
if [ -z "$CURRENT_TAG" ]; then
  echo "BŁĄD: brak klucza IMAGE_TAG w .env." >&2
  exit 1
fi
# Rejestr lokalny ćwiczenia nie może brudzić repozytorium (domyślnie plik
# jest ignorowany przez git, ale można wskazać inny przez ROLLBACK_LOG).
ROLLBACK_LOG="${ROLLBACK_LOG:-${ROOT}/infra/scripts/rollback.log}"

# (0) Sprawdzenie kompatybilności migracji — blokuje rollback przy zmianach
# nieodwracalnych (D-11 krok 3). Brak skryptu = pomiń z ostrzeżeniem.
COMPAT_SCRIPT="${ROOT}/scripts/check-migration-compat.mjs"

# Serwer wdrożeniowy może nie mieć Node (uruchamia tylko Dockera), dlatego
# sprawdzenie działa też w kontenerze bieżącego obrazu API — ten sam, który
# właśnie działa. Kod 1 = realne naruszenie, inny = brak możliwości sprawdzenia.
run_compat_check() {
  local from="$1" to="$2" runner
  if command -v node >/dev/null 2>&1; then
    node "$COMPAT_SCRIPT" --from "$from" --to "$to"
    return
  fi
  runner="${IMAGE_REGISTRY}/ordynariat-api:${CURRENT_TAG}"
  if ! docker image inspect "$runner" >/dev/null 2>&1; then
    # Auto-rollback po nieudanym pobraniu nowego obrazu: bieżącego obrazu może
    # nie być, ale docelowy (poprzedni) zwykle działa. Analiza jest
    # konserwatywna, więc użycie starszego obrazu nadal blokuje realne usunięcia.
    runner="${IMAGE_REGISTRY}/ordynariat-api:${TARGET_TAG}"
    if docker image inspect "$runner" >/dev/null 2>&1; then
      echo "OSTRZEŻENIE: brak obrazu ${CURRENT_TAG} — sprawdzam migracje obrazem ${TARGET_TAG}." >&2
    fi
  fi
  if ! docker image inspect "$runner" >/dev/null 2>&1; then
    echo "OSTRZEŻENIE: brak node i obrazów ${CURRENT_TAG}/${TARGET_TAG} — nie można sprawdzić migracji." >&2
    return 3
  fi
  docker run --rm --entrypoint node \
    -v "${ROOT}:/repo:ro" -w /repo \
    "$runner" scripts/check-migration-compat.mjs --from "$from" --to "$to"
}

if [ -f "$COMPAT_SCRIPT" ]; then
  log_step "sprawdzam kompatybilność migracji ${CURRENT_TAG} -> ${TARGET_TAG}"
  if run_compat_check "$CURRENT_TAG" "$TARGET_TAG"; then
    log_step "kompatybilność migracji: OK"
  else
    COMPAT_RC=$?
    if [ "$COMPAT_RC" -eq 1 ]; then
      echo "BŁĄD: rollback zablokowany — nowsza migracja usunęła pole używane przez starszą wersję." >&2
      echo "Decyzja człowieka wymagana (AGENTS.md §13 pkt 2). Bezpieczna droga: odtworzenie backupu." >&2
    else
      echo "BŁĄD: nie udało się sprawdzić kompatybilności migracji (kod ${COMPAT_RC}) — rollback przerwany." >&2
    fi
    exit 1
  fi
else
  echo "OSTRZEŻENIE: brak scripts/check-migration-compat.mjs — pomijam sprawdzenie migracji." >&2
fi

# (a) Sprawdź, czy obraz z danym tagiem jest dostępny.
# Obraz obecny lokalnie wystarczy do rollbacku — rejestr bywa nieosiągalny
# w trakcie incydentu, a liczy się to, co serwer może uruchomić.
# Bez obrazu nie zmieniamy wersji (exit 2).
TARGET_IMAGE="${IMAGE_REGISTRY}/ordynariat-api:${TARGET_TAG}"
log_step "sprawdzam obraz ${TARGET_IMAGE}"
if docker image inspect "$TARGET_IMAGE" >/dev/null 2>&1; then
  log_step "obraz ${TARGET_TAG} jest dostępny lokalnie"
elif ! docker manifest inspect "$TARGET_IMAGE" >/dev/null 2>&1 \
  && ! docker pull "$TARGET_IMAGE" >/dev/null 2>&1; then
  echo "BŁĄD: obraz ${TARGET_TAG} nie jest dostępny lokalnie ani w rejestrze ${IMAGE_REGISTRY} — wersja niezmieniona." >&2
  exit 2
else
  log_step "obraz ${TARGET_TAG} pobrany z rejestru ${IMAGE_REGISTRY}"
fi

# (b)-(c) Zapisz bieżący tag jako wycofany, ustaw docelowy (atomowo, 600).
set_image_tag() {
  set_image_tag_in_file "$ENV_FILE" "$1"
}

set_image_tag "$TARGET_TAG"
log_step "IMAGE_TAG ustawiony na ${TARGET_TAG} (poprzedni: ${CURRENT_TAG})"

# Sprawdza, czy wszystkie obrazy z konfiguracji compose są już lokalnie.
# Gdy tak — rollback nie potrzebuje dostępu do rejestru obrazów.
all_compose_images_local() {
  local images img count=0
  images="$(docker compose --env-file "$ENV_FILE" "${COMPOSE_FILES[@]}" config --images)" || return 1
  while IFS= read -r img; do
    [ -n "$img" ] || continue
    count=$((count + 1))
    docker image inspect "$img" >/dev/null 2>&1 || return 1
  done <<< "$images"
  [ "$count" -gt 0 ]
}

bring_up() {
  if all_compose_images_local; then
    log_step "docker compose pull: pominięto (wszystkie obrazy dostępne lokalnie)"
  else
    log_step "docker compose pull: start"
    timeout 120 docker compose --env-file "$ENV_FILE" "${COMPOSE_FILES[@]}" pull || return 1
    log_step "docker compose pull: OK"
  fi
  log_step "docker compose up -d: start"
  timeout 120 docker compose --env-file "$ENV_FILE" "${COMPOSE_FILES[@]}" up -d || return 1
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

# Smoke po rollbacku: produkcja read-only, OTP tylko na stagingu.
run_smoke() {
  if [ "$DEPLOY_ENV" = "staging" ]; then
    SMOKE_OTP=1 bash "${ROOT}/infra/scripts/smoke.sh" "$BASE_URL"
  else
    SMOKE_OTP=0 bash "${ROOT}/infra/scripts/smoke.sh" "$BASE_URL"
  fi
}

SMOKE_RESULT="FAIL"
if bring_up && run_smoke; then
  SMOKE_RESULT="PASS"
  log_step "smoke test: OK"
else
  # (g) Błąd — przywróć tag sprzed rollbacku.
  echo "BŁĄD: rollback do ${TARGET_TAG} nie przeszedł — przywracam ${CURRENT_TAG}." >&2
  set_image_tag "$CURRENT_TAG"
  bring_up || echo "OSTRZEŻENIE: podniesienie poprzedniej wersji też wymaga sprawdzenia ręcznego." >&2
  run_smoke || true
  ROLLBACK_LINE="ROLLBACK|$(date -u +%F)|${CURRENT_TAG}|${TARGET_TAG}|${REASON:-brak powodu}|FAIL (przywrócono ${CURRENT_TAG})"
  echo "$ROLLBACK_LINE"
  echo "$ROLLBACK_LINE" >> "$ROLLBACK_LOG" || true
  exit 1
fi

# Wpis do wklejenia do rejestru wdrożeń w docs/architecture/operacje.md.
ROLLBACK_LINE="ROLLBACK|$(date -u +%F)|${CURRENT_TAG}|${TARGET_TAG}|${REASON:-brak powodu}|${SMOKE_RESULT}"
echo "$ROLLBACK_LINE"
echo "$ROLLBACK_LINE" >> "$ROLLBACK_LOG" || true
log_step "rollback finished: ${TARGET_TAG} działa"
