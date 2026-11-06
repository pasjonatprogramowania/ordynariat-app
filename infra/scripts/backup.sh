#!/usr/bin/env bash
# backup.sh — spójna kopia bazy i plików Ordynariat App (D-15/D-16).
# Użycie: backup.sh [--mode auto|api|sqlite] [--dest KAT] [--source KAT] [--label TEKST] [--require-encryption]
# Kody: 0 sukces, 1 błąd, 2 błąd weryfikacji, 3 blokada zajęta.
# W APP_ENV=production szyfrowanie jest wymuszone niezależnie od flagi (S-08).
# Backupy nie opuszczają serwera bez BACKUP_OFFSITE_CMD (opcjonalny hook, § 3.6
# w docs/architecture/operacje.md).
# Na stdout dokładnie jedna linia podsumowania (bez sekretów); szczegóły w logu.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="${BACKUP_REPO_ROOT:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
# shellcheck disable=SC1091
source "$SCRIPT_DIR/lib/backup-common.sh"

MODE="auto"
DEST="${BACKUP_DEST:-/var/backups/ordynariat}"
SOURCE="${PB_DATA_DIR:-/var/lib/docker/volumes/pb_data/_data}"
LABEL=""
APP_ENV_NORM="$(printf '%s' "${APP_ENV:-}" | tr '[:upper:]' '[:lower:]')"
REQUIRE_ENC="${BACKUP_REQUIRE_ENCRYPTION:-0}"
# Produkcja nigdy nie zostawia jawnej kopii, nawet przy błędnym .env (S-08).
if [ "$APP_ENV_NORM" = "production" ]; then REQUIRE_ENC=1; fi
# Offsite: opcjonalny program dostający ścieżkę zaszyfrowanego archiwum.
# Dostawca (rclone/restic/S3) wymaga ADR — patrz docs/architecture/operacje.md § 3.6.
OFFSITE_CMD="${BACKUP_OFFSITE_CMD:-}"

usage() {
  echo "Użycie: backup.sh [--mode auto|api|sqlite] [--dest KAT] [--source KAT] [--label TEKST] [--require-encryption]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --mode) MODE="${2:?brak wartości --mode}"; shift 2 ;;
    --mode=*) MODE="${1#--mode=}"; shift ;;
    --dest) DEST="${2:?brak wartości --dest}"; shift 2 ;;
    --dest=*) DEST="${1#--dest=}"; shift ;;
    --source) SOURCE="${2:?brak wartości --source}"; shift 2 ;;
    --source=*) SOURCE="${1#--source=}"; shift ;;
    --label) LABEL="${2:?brak wartości --label}"; shift 2 ;;
    --label=*) LABEL="${1#--label=}"; shift ;;
    --require-encryption) REQUIRE_ENC=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "backup.sh: nieznany argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

case "$MODE" in
  auto|api|sqlite) ;;
  *) echo "backup.sh: zły tryb: $MODE (auto|api|sqlite)" >&2; exit 1 ;;
esac

command -v tar >/dev/null 2>&1 || { echo "backup FAIL reason=no-tar"; exit 1; }
command -v sqlite3 >/dev/null 2>&1 || { echo "backup FAIL reason=no-sqlite3"; exit 1; }

mkdir -p "$DEST" 2>/dev/null || { echo "backup FAIL reason=no-dest"; exit 1; }
chmod 700 "$DEST" 2>/dev/null || true

# Log: jawny BACKUP_LOG albo domyślny; przy braku dostępu katalog docelowy backupu.
LOG_FILE="${BACKUP_LOG:-/var/log/ordynariat/backup.log}"
if ! (mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null && touch "$LOG_FILE" 2>/dev/null); then
  LOG_FILE="$DEST/backup.log"
  touch "$LOG_FILE" 2>/dev/null || LOG_FILE="/dev/null"
fi

fail() { # <kod> <powód>
  local code="$1"; shift
  backup_log "$LOG_FILE" "ERROR" "$*"
  echo "backup FAIL reason=$*"
  exit "$code"
}

warn() { backup_log "$LOG_FILE" "WARN" "$*"; echo "backup.sh: ostrzeżenie: $*" >&2; }

# Klucz publiczny: ścieżka względna liczy się od repo, nie od CWD (S-08).
RECIPIENT_FILE="${BACKUP_AGE_RECIPIENT:-infra/age/recipient.txt}"
case "$RECIPIENT_FILE" in
  /*) ;;
  *) RECIPIENT_FILE="$REPO_ROOT/$RECIPIENT_FILE" ;;
esac
RECIPIENT="$(backup_valid_recipient "$RECIPIENT_FILE")"

# Brak klucza w produkcji (albo jawnej kopii przy offsite) przerywa backup
# PRZED utworzeniem katalogu z danymi osobowymi.
if [ "$REQUIRE_ENC" = "1" ] && [ -z "$RECIPIENT" ]; then
  fail 1 "encryption-required"
fi
if [ -n "$RECIPIENT" ] && ! command -v age >/dev/null 2>&1; then
  fail 1 "no-age"
fi
if [ -n "$OFFSITE_CMD" ] && [ -z "$RECIPIENT" ]; then
  fail 1 "offsite-requires-encryption"
fi

# Blokada przeciw równoległym przebiegom (harmonogram + wdrożenie).
LOCK_FILE="$DEST/.backup.lock"
exec 9>"$LOCK_FILE" || fail 1 "no-lock"
if ! flock -n 9; then
  backup_log "$LOG_FILE" "WARN" "pominięto: inny backup w toku (blokada zajęta)"
  echo "backup SKIP reason=locked"
  exit 3
fi
chmod 600 "$LOCK_FILE" 2>/dev/null || true

# Miejsce na dysku przed kopiowaniem.
MIN_FREE="${BACKUP_MIN_FREE_KB:-102400}"
FREE_KB="$(df -Pk "$DEST" 2>/dev/null | awk 'NR==2 {print $4}')"
if ! [[ "$FREE_KB" =~ ^[0-9]+$ ]]; then
  fail 1 "df-unknown"
fi
if [ "$FREE_KB" -lt "$MIN_FREE" ]; then
  fail 1 "no-space"
fi

TS="$(date -u +%F_%H%M)"
LABEL_SAFE="$(printf '%s' "$LABEL" | tr -c '[:alnum:]_-' '-' | cut -c1-32)"
if [ -n "$LABEL_SAFE" ]; then DIRNAME="${TS}-${LABEL_SAFE}"; else DIRNAME="$TS"; fi
KIND="$(backup_kind)"
WORKDIR="$DEST/$DIRNAME"
# Dwa przebiegi w tej samej minucie nie mogą użyć tego samego katalogu.
if [ -e "$WORKDIR" ]; then DIRNAME="${DIRNAME}-$(date -u +%S)"; WORKDIR="$DEST/$DIRNAME"; fi
mkdir -p "$WORKDIR" || fail 1 "no-workdir"
chmod 700 "$WORKDIR"

DB_FILE="$WORKDIR/data.db"
ZIP_FILE="$WORKDIR/api-backup.zip"
PB_URL="${PB_URL:-http://127.0.0.1:8090}"
API_TIMEOUT="${PB_API_TIMEOUT:-15}"

# api_usable — narzędzia (curl/unzip/sqlite3) i dane logowania superusera.
api_usable() {
  command -v curl >/dev/null 2>&1 \
    && command -v unzip >/dev/null 2>&1 \
    && command -v sqlite3 >/dev/null 2>&1 \
    && [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]
}

# api_newest_key <lista_json> <klucze_przed> — najnowszy klucz wg modified,
# najlepiej spoza listy sprzed wywołania POST.
api_newest_key() {
  local list="$1" before="$2"
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$list" | BEFORE="$before" python3 -c '
import os, sys, json
try:
    items = json.load(sys.stdin)
except Exception:
    print("")
    raise SystemExit
old = set(os.environ.get("BEFORE", "").split())
best = ""
bestm = ""
for it in items if isinstance(items, list) else []:
    if not isinstance(it, dict) or not it.get("key"):
        continue
    m = str(it.get("modified", ""))
    if it["key"] not in old and m >= bestm:
        bestm = m
        best = it["key"]
if not best:
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict) or not it.get("key"):
            continue
        m = str(it.get("modified", ""))
        if m >= bestm:
            bestm = m
            best = it["key"]
print(best)
' 2>/dev/null || true
  else
    printf '%s' "$list" | grep -o '"key"[[:space:]]*:[[:space:]]*"[^"]*"' | tail -1 | sed 's/.*"\([^"]*\)"$/\1/'
  fi
}

# api_backup_to <plik_db> <plik_zip> — kopia przez Backups API (0 = ok).
api_backup_to() {
  local db_out="$1" zip_out="$2"
  local auth_json token code list key before i inner
  curl -fsS --max-time "$API_TIMEOUT" "$PB_URL/api/health" >/dev/null 2>&1 || return 1
  local payload
  payload="$(mktemp)" || return 1
  chmod 600 "$payload"
  printf '{"identity":"%s","password":"%s"}' \
    "$(backup_json_escape "${PB_ADMIN_EMAIL:-}")" \
    "$(backup_json_escape "${PB_ADMIN_PASSWORD:-}")" >"$payload"
  auth_json="$(curl -sS --max-time "$API_TIMEOUT" -X POST \
    "$PB_URL/api/collections/_superusers/auth-with-password" \
    -H 'Content-Type: application/json' --data-binary "@$payload" 2>/dev/null)"
  rm -f "$payload"
  if command -v python3 >/dev/null 2>&1; then
    token="$(printf '%s' "$auth_json" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("token",""))' 2>/dev/null || true)"
  else
    token="$(printf '%s' "$auth_json" | sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
  fi
  [ -n "$token" ] || return 1
  # Lista PRZED utworzeniem kopii — pozwala odróżnić nowy plik od poprzednich.
  before="$(curl -sS --max-time "$API_TIMEOUT" "$PB_URL/api/backups" \
    -H "Authorization: $token" 2>/dev/null | grep -o '"key"[[:space:]]*:[[:space:]]*"[^"]*"' || true)"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time "$API_TIMEOUT" \
    -X POST "$PB_URL/api/backups" -H "Authorization: $token" 2>/dev/null)"
  { [ "$code" = "204" ] || [ "$code" = "200" ]; } || return 1
  key=""
  for i in 1 2 3 4 5; do
    list="$(curl -sS --max-time "$API_TIMEOUT" "$PB_URL/api/backups" \
      -H "Authorization: $token" 2>/dev/null || true)"
    [ -n "$list" ] || { sleep 2; continue; }
    key="$(api_newest_key "$list" "$before")"
    if [ -n "$key" ] && [ -f "$SOURCE/backups/$key" ]; then break; fi
    key=""
    sleep 2
  done
  [ -n "$key" ] || return 1
  cp -a "$SOURCE/backups/$key" "$zip_out" || return 1
  chmod 600 "$zip_out"
  unzip -t "$zip_out" >/dev/null 2>&1 || return 1
  if ! unzip -p "$zip_out" data.db >"$db_out.tmp" 2>/dev/null; then
    inner="$(unzip -Z1 "$zip_out" 2>/dev/null | grep '\.db$' | head -1 || true)"
    [ -n "$inner" ] || return 1
    unzip -p "$zip_out" "$inner" >"$db_out.tmp" 2>/dev/null || return 1
  fi
  mv "$db_out.tmp" "$db_out"
  return 0
}

# sqlite_backup_to <plik_db> — spójna kopia sqlite3 .backup (0 = ok).
sqlite_backup_to() {
  local db_out="$1" tmp
  [ -f "$SOURCE/data.db" ] || return 1
  tmp="$(mktemp "$(dirname "$db_out")/.sqlite-tmp.XXXXXX")" || return 1
  if ! sqlite3 "$SOURCE/data.db" ".backup '$tmp'" 2>/dev/null; then
    rm -f "$tmp"
    return 1
  fi
  mv "$tmp" "$db_out"
  return 0
}

EFFECTIVE=""
if [ "$MODE" = "api" ]; then
  api_usable || fail 1 "api-unavailable"
  api_backup_to "$DB_FILE" "$ZIP_FILE" || fail 1 "api-failed"
  EFFECTIVE="api"
elif [ "$MODE" = "sqlite" ]; then
  sqlite_backup_to "$DB_FILE" || fail 1 "sqlite-failed"
  EFFECTIVE="sqlite"
else
  # auto = oba warianty (ADR-0011 pkt 3): snapshot sqlite zawsze, a gdy API
  # odpowiada — dodatkowo oryginalny ZIP z Backups API.
  sqlite_backup_to "$DB_FILE" || fail 1 "sqlite-failed"
  EFFECTIVE="sqlite"
  if api_usable; then
    API_DB="$WORKDIR/api-data.db"
    if api_backup_to "$API_DB" "$ZIP_FILE" 2>/dev/null \
      && [ "$(sqlite3 "$API_DB" 'PRAGMA integrity_check;' 2>/dev/null || true)" = "ok" ]; then
      rm -f "$API_DB"
      EFFECTIVE="api+sqlite"
    else
      rm -f "$API_DB" "$ZIP_FILE"
      warn "Backups API niedostępne — pozostaje snapshot sqlite3 .backup"
    fi
  fi
fi

# Pliki: storage/ osobno (rsync z --delete w obrębie backupu).
if [ -d "$SOURCE/storage" ]; then
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete "$SOURCE/storage/" "$WORKDIR/storage/" 2>/dev/null \
      || fail 1 "rsync-failed"
  else
    warn "brak rsync — kopiuję storage przez cp -a"
    cp -a "$SOURCE/storage" "$WORKDIR/storage" 2>/dev/null \
      || fail 1 "storage-copy-failed"
  fi
fi

# Reszta pb_data bez bazy, WAL/SHM, storage i backupów API.
mkdir -p "$WORKDIR/pb_data-extra"
tar -cf - -C "$SOURCE" --exclude='./data.db' --exclude='./data.db-wal' \
  --exclude='./data.db-shm' --exclude='./storage' --exclude='./backups' . 2>/dev/null \
  | tar -xf - -C "$WORKDIR/pb_data-extra" 2>/dev/null \
  || fail 1 "extra-copy-failed"

# Weryfikacja: rozmiar, suma, integralność SQLite.
[ -f "$DB_FILE" ] && [ -s "$DB_FILE" ] || fail 2 "db-missing"
DB_SHA="$(backup_sha256 "$DB_FILE")"
[ -n "$DB_SHA" ] || fail 2 "db-sha"
DB_CHECK="$(sqlite3 "$DB_FILE" 'PRAGMA integrity_check;' 2>/dev/null || true)"
[ "$DB_CHECK" = "ok" ] || fail 2 "db-integrity"

chmod 700 "$WORKDIR"
find "$WORKDIR" -type d -exec chmod 700 {} + 2>/dev/null || true
find "$WORKDIR" -type f -exec chmod 600 {} + 2>/dev/null || true

# Agregaty i manifest (manifest trafia do archiwum, więc flagi
# encrypted/archive są docelowe już przed szyfrowaniem).
STORAGE_COUNT=0; STORAGE_SIZE=0
if [ -d "$WORKDIR/storage" ]; then
  STORAGE_COUNT="$(find "$WORKDIR/storage" -type f 2>/dev/null | wc -l | tr -d ' ')"
  STORAGE_SIZE="$(du -sb "$WORKDIR/storage" 2>/dev/null | cut -f1)"
fi
EXTRA_COUNT="$(find "$WORKDIR/pb_data-extra" -type f 2>/dev/null | wc -l | tr -d ' ')"
EXTRA_SIZE="$(du -sb "$WORKDIR/pb_data-extra" 2>/dev/null | cut -f1)"
DIR_SIZE="$(du -sb "$WORKDIR" 2>/dev/null | cut -f1)"
APP_VER="$(backup_app_version "$REPO_ROOT")"
MIG_VER="$(backup_migration_version "$REPO_ROOT")"
CREATED_AT="$(date -u +%FT%TZ)"

ARCHIVE_NAME=""
ENCRYPTED_JSON="false"
ARCHIVE_JSON="null"
if [ -n "$RECIPIENT" ]; then
  # Rodzaj przed etykietą — retention.sh rozpoznaje wzorzec także z etykietą.
  ARCHIVE_NAME="backup-${TS}-${KIND}${LABEL_SAFE:+-$LABEL_SAFE}.tar.gz.age"
  ENCRYPTED_JSON="true"
  ARCHIVE_JSON="\"$ARCHIVE_NAME\""
fi

FILES_JSON="    {\"path\": \"data.db\", \"sha256\": \"$DB_SHA\", \"sizeBytes\": $(backup_fsize "$DB_FILE")}"
case "$EFFECTIVE" in
  api|api+sqlite)
    FILES_JSON="$FILES_JSON,
    {\"path\": \"api-backup.zip\", \"sha256\": \"$(backup_sha256 "$ZIP_FILE")\", \"sizeBytes\": $(backup_fsize "$ZIP_FILE")}"
    ;;
esac
FILES_JSON="$FILES_JSON,
    {\"path\": \"storage/\", \"fileCount\": $STORAGE_COUNT, \"sizeBytes\": ${STORAGE_SIZE:-0}},
    {\"path\": \"pb_data-extra/\", \"fileCount\": $EXTRA_COUNT, \"sizeBytes\": ${EXTRA_SIZE:-0}}"

write_manifest() { # <encrypted> <archive_json>
  cat >"$WORKDIR/manifest.json" <<EOF
{
  "createdAt": "$CREATED_AT",
  "mode": "$EFFECTIVE",
  "kind": "$KIND",
  "label": "$(backup_json_escape "$LABEL")",
  "source": "$(backup_json_escape "$SOURCE")",
  "appVersion": "$(backup_json_escape "$APP_VER")",
  "migrationVersion": "$(backup_json_escape "$MIG_VER")",
  "integrityOk": true,
  "sizeBytes": ${DIR_SIZE:-0},
  "encrypted": $1,
  "archive": $2,
  "files": [
$FILES_JSON
  ]
}
EOF
  chmod 600 "$WORKDIR/manifest.json"
}
write_manifest "$ENCRYPTED_JSON" "$ARCHIVE_JSON"

FINAL_SIZE="${DIR_SIZE:-0}"
FINAL_TARGET="$DIRNAME"
OFFSITE_JSON="false"

# Szyfrowanie po weryfikacji: tar | age, potem usunięcie jawnego katalogu.
if [ -n "$RECIPIENT" ]; then
  if ! tar -czf - -C "$DEST" "$DIRNAME" 2>/dev/null \
    | age --encrypt --recipient "$RECIPIENT" -o "$DEST/$ARCHIVE_NAME.tmp" 2>/dev/null; then
    rm -f "$DEST/$ARCHIVE_NAME.tmp"
    write_manifest "false" "null"
    fail 1 "encrypt-failed"
  fi
  mv "$DEST/$ARCHIVE_NAME.tmp" "$DEST/$ARCHIVE_NAME"
  chmod 600 "$DEST/$ARCHIVE_NAME"
  [ -s "$DEST/$ARCHIVE_NAME" ] || { write_manifest "false" "null"; fail 1 "encrypt-empty"; }
  if command -v shred >/dev/null 2>&1; then
    find "$WORKDIR" -type f -exec shred -u {} + 2>/dev/null || true
    rm -rf "$WORKDIR"
  else
    warn "brak shred — usuwam jawny katalog przez rm -rf"
    rm -rf "$WORKDIR"
  fi
  FINAL_SIZE="$(backup_fsize "$DEST/$ARCHIVE_NAME")"
  FINAL_TARGET="$ARCHIVE_NAME"
  backup_log "$LOG_FILE" "INFO" "backup zaszyfrowany: $ARCHIVE_NAME"
  if [ -n "$OFFSITE_CMD" ]; then
    if ! "$OFFSITE_CMD" "$DEST/$ARCHIVE_NAME"; then
      fail 1 "offsite-failed"
    fi
    OFFSITE_JSON="true"
    backup_log "$LOG_FILE" "INFO" "offsite OK: $ARCHIVE_NAME"
  fi
else
  if [ "$REQUIRE_ENC" = "1" ]; then
    rm -rf "$WORKDIR"
    fail 1 "encryption-required"
  fi
  warn "brak poprawnego klucza age — zostawiam jawny katalog $DIRNAME"
fi

# Stan dla monitoringu — zapis atomowy.
FINISHED_AT="$(date -u +%FT%TZ)"
TMP_LAST="$(mktemp "$DEST/.last-backup.XXXXXX")" || fail 1 "last-backup-tmp"
cat >"$TMP_LAST" <<EOF
{"finishedAt": "$FINISHED_AT", "sizeBytes": $FINAL_SIZE, "mode": "$EFFECTIVE", "integrityOk": true, "encrypted": $ENCRYPTED_JSON, "offsite": $OFFSITE_JSON, "kind": "$KIND", "archive": ${ARCHIVE_JSON}}
EOF
chmod 600 "$TMP_LAST"
mv "$TMP_LAST" "$DEST/last-backup.json"

backup_log "$LOG_FILE" "INFO" "backup OK tryb=$EFFECTIVE rodzaj=$KIND cel=$FINAL_TARGET rozmiar=$FINAL_SIZE"
echo "backup OK mode=$EFFECTIVE kind=$KIND target=$FINAL_TARGET size=$FINAL_SIZE integrity=ok"
