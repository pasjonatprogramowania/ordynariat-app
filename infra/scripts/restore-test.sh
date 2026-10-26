#!/usr/bin/env bash
# restore-test.sh — kwartalny test odtworzenia backupu (D-17).
# Użycie: restore-test.sh [--backup PLIK] [--dest KAT] [--keep] [--no-record] [--record-file PLIK]
# Bez --backup bierze najnowszy backup-*.tar.gz.age z ${BACKUP_DEST:-...}.
# Wpis do rejestru dopisuje po nagłówku "### 4.4" w ${RESTORE_RECORD_FILE:-docs/.../operacje.md}.
# Kody: 0 sukces, 1 niepowodzenie odtworzenia/testu, 2 brak klucza prywatnego.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

BACKUP=""
DEST_OVERRIDE=""
KEY_FILE=""
KEEP=0
NO_RECORD=0
RECORD_FILE="${RESTORE_RECORD_FILE:-$REPO_ROOT/docs/architecture/operacje.md}"

usage() {
  echo "Użycie: restore-test.sh [--backup PLIK] [--dest KAT] [--keep] [--no-record] [--record-file PLIK]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --backup) BACKUP="${2:?brak wartości --backup}"; shift 2 ;;
    --backup=*) BACKUP="${1#--backup=}"; shift ;;
    --dest) DEST_OVERRIDE="${2:?brak wartości --dest}"; shift 2 ;;
    --dest=*) DEST_OVERRIDE="${1#--dest=}"; shift ;;
    --key) KEY_FILE="${2:?brak wartości --key}"; shift 2 ;;
    --key=*) KEY_FILE="${1#--key=}"; shift ;;
    --keep) KEEP=1; shift ;;
    --no-record) NO_RECORD=1; shift ;;
    --record-file) RECORD_FILE="${2:?brak wartości --record-file}"; shift 2 ;;
    --record-file=*) RECORD_FILE="${1#--record-file=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "restore-test.sh: nieznany argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [ -z "$BACKUP" ]; then
  SEARCH="${BACKUP_DEST:-/var/backups/ordynariat}"
  BACKUP="$(ls -1 "$SEARCH"/backup-*.tar.gz.age 2>/dev/null | sort | tail -1 || true)"
fi
[ -n "$BACKUP" ] || { echo "restore-test.sh: BŁĄD: brak backupu (podaj --backup PLIK)" >&2; exit 1; }
[ -f "$BACKUP" ] || [ -d "$BACKUP" ] || { echo "restore-test.sh: BŁĄD: backup nie istnieje" >&2; exit 1; }

# Brak klucza prywatnego to osobny kod (2) — sprawdzamy przed odtworzeniem.
KEY_CANDIDATE="${KEY_FILE:-${AGE_IDENTITY_FILE:-$HOME/.age/ordynariat.txt}}"
if [ -f "$BACKUP" ] && [ ! -f "$KEY_CANDIDATE" ]; then
  echo "restore-test.sh: BŁĄD: brak klucza prywatnego do odszyfrowania" >&2
  exit 2
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/restore-test.XXXXXX")" || { echo "restore-test.sh: BŁĄD: brak katalogu tymczasowego" >&2; exit 1; }
if [ -n "$DEST_OVERRIDE" ]; then
  RESTORED="$DEST_OVERRIDE"
  mkdir -p "$RESTORED" || { echo "restore-test.sh: BŁĄD: nie utworzę --dest" >&2; exit 1; }
  if [ -n "$(ls -A "$RESTORED" 2>/dev/null)" ]; then
    echo "restore-test.sh: BŁĄD: --dest musi być pusty (test nie nadpisuje danych)" >&2
    exit 1
  fi
else
  RESTORED="$WORK/restored"
fi

cleanup() {
  if [ "$KEEP" -ne 1 ] && [ -z "$DEST_OVERRIDE" ]; then
    rm -rf "$WORK"
  fi
}

START="$(date +%s)"
RESTORE_ARGS=("$BACKUP" --dest "$RESTORED" --force)
if [ -n "$KEY_FILE" ]; then RESTORE_ARGS+=(--key "$KEY_FILE"); fi
if ! "$SCRIPT_DIR/restore.sh" "${RESTORE_ARGS[@]}" >/dev/null 2>"$WORK/restore.err"; then
  cat "$WORK/restore.err" >&2 || true
  echo "restore-test.sh: BŁĄD: odtworzenie nie powiodło się" >&2
  cleanup
  exit 1
fi

DB="$RESTORED/data.db"
if [ -f "$DB" ]; then
  CHECK="$(sqlite3 "$DB" 'PRAGMA integrity_check;' 2>/dev/null || true)"
  if [ "$CHECK" != "ok" ]; then
    echo "restore-test.sh: BŁĄD: integrity_check odtworzonej bazy: ${CHECK:-błąd}" >&2
    cleanup
    exit 1
  fi
fi

# Liczby rekordów, jeśli tabele istnieją.
COUNTS=""
for t in users pilgrimages participants; do
  if [ -f "$DB" ] && [ "$(sqlite3 "$DB" "SELECT name FROM sqlite_master WHERE type='table' AND name='$t';" 2>/dev/null || true)" = "$t" ]; then
    n="$(sqlite3 "$DB" "SELECT COUNT(*) FROM \"$t\";" 2>/dev/null || true)"
    COUNTS="$COUNTS $t=${n:-?}"
  fi
done
COUNTS="$(printf '%s' "$COUNTS" | sed 's/^ //;s/ /,/g')"
[ -n "$COUNTS" ] || COUNTS="brak-tabel"

# Opcjonalny smoke — tylko gdy ustawiono SMOKE_URL.
SMOKE="skip"
if [ -n "${SMOKE_URL:-}" ]; then
  SMOKE_URL_TRIMMED="${SMOKE_URL%/}"
  if curl -fsS --max-time 10 "$SMOKE_URL_TRIMMED/healthz" >/dev/null 2>&1; then
    SMOKE="ok"
  else
    echo "restore-test.sh: BŁĄD: smoke $SMOKE_URL_TRIMMED/healthz nie przeszedł" >&2
    cleanup
    exit 1
  fi
fi

END="$(date +%s)"
DUR=$((END - START))

RESULT="OK"
if [ "$NO_RECORD" -ne 1 ]; then
  RUN_DATE="$(date -u +%F)"
  BASE="$(basename "$BACKUP")"
  BACKUP_DATE="$(printf '%s' "$BASE" | grep -o '[0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\}' | head -1 || true)"
  [ -n "$BACKUP_DATE" ] || BACKUP_DATE="$RUN_DATE"
  ROW="| $RUN_DATE | restore-test.sh | $BASE | $BACKUP_DATE | $DUR s | $RESULT $COUNTS |"
  if [ -f "$RECORD_FILE" ] && HLINE="$(grep -n '^### 4\.4' "$RECORD_FILE" | head -1 | cut -d: -f1)" && [ -n "$HLINE" ]; then
    NEXT="$(awk -v h="$HLINE" 'NR>h && /^#/ {print NR; exit}' "$RECORD_FILE")"
    if [ -z "$NEXT" ]; then NEXT=$(($(wc -l <"$RECORD_FILE") + 2)); fi
    LAST="$(awk -v h="$HLINE" -v n="$NEXT" 'NR>h && NR<n && /^\|/ {print NR}' "$RECORD_FILE" | tail -1)"
    if [ -z "$LAST" ]; then LAST="$HLINE"; fi
    TMP_REC="$(mktemp)" && {
      head -n "$LAST" "$RECORD_FILE" >"$TMP_REC"
      printf '%s\n' "$ROW" >>"$TMP_REC"
      tail -n +"$((LAST + 1))" "$RECORD_FILE" >>"$TMP_REC"
      cat "$TMP_REC" >"$RECORD_FILE"
      rm -f "$TMP_REC"
      echo "restore-test.sh: dopisano wpis do rejestru" >&2
    } || echo "restore-test.sh: ostrzeżenie: nie dopisano wpisu do rejestru" >&2
  else
    echo "restore-test.sh: ostrzeżenie: brak nagłówka ### 4.4 w rejestrze — pomijam wpis" >&2
  fi
fi

cleanup
echo "restore-test OK backup=$(basename "$BACKUP") time=${DUR}s counts=[$COUNTS] smoke=$SMOKE integrity=ok"
