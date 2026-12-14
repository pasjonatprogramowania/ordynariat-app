#!/usr/bin/env bash
# retention.sh — rotacja zaszyfrowanych kopii: zostają tylko kopie z ostatnich
# BACKUP_KEEP_DAYS dni (domyślnie 14), niezależnie od rodzaju (ADR-0085, D-16).
# Kopia z danymi pielgrzymki wygasa więc najpóźniej 14 dni po czystce w bazie.
# Użycie: retention.sh [--dry-run] [--now RRRR-MM-DD] [--dest KAT]
# Pliki: backup-<RRRR-MM-DD_HHMM>-<daily|weekly|monthly>.tar.gz.age
# Kody: 0 sukces, 1 błąd, 2 naruszenie polityki (tylko gdy RETENTION_REQUIRE_FULL=1
# i w oknie retencji nie ma żadnej kopii; wtedy nic nie jest usuwane).
# Usuwa dopiero po wypisaniu planu; plików spoza wzorca nigdy nie rusza.
set -euo pipefail
umask 077

DRY_RUN=0
NOW=""
DEST="${BACKUP_DEST:-/var/backups/ordynariat}"

usage() {
  echo "Użycie: retention.sh [--dry-run] [--now RRRR-MM-DD] [--dest KAT]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --now) NOW="${2:?brak wartości --now}"; shift 2 ;;
    --now=*) NOW="${1#--now=}"; shift ;;
    --dest) DEST="${2:?brak wartości --dest}"; shift 2 ;;
    --dest=*) DEST="${1#--dest=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "retention.sh: nieznany argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

[ -d "$DEST" ] || { echo "retention FAIL reason=no-dest" >&2; echo "retention FAIL reason=no-dest"; exit 1; }

LOG_FILE="${RETENTION_LOG:-$DEST/retention.log}"
touch "$LOG_FILE" 2>/dev/null || LOG_FILE="/dev/null"

rlog() {
  printf '%s [%s] %s\n' "$(date -u +%FT%TZ)" "$1" "$2" >>"$LOG_FILE" 2>/dev/null || true
}

NOW_MSG="${NOW:-$(date -u +%F)}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
[[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || { echo "retention FAIL reason=bad-keep-days"; exit 1; }
# Kopie z datą <= CUTOFF są starsze niż KEEP_DAYS dni i idą do usunięcia.
CUTOFF="$(date -u -d "$NOW_MSG - $KEEP_DAYS days" +%F 2>/dev/null)" || { echo "retention FAIL reason=bad-now"; exit 1; }
rlog "INFO" "start (now=$NOW_MSG, keep-days=$KEEP_DAYS, dry-run=$DRY_RUN, dest=$DEST)"

# Lista: "TS kind pełna_ścieżka", posortowana od najnowszej.
LIST="$(mktemp)" || { echo "retention FAIL reason=tmp"; exit 1; }
trap 'rm -f "$LIST"' EXIT
for f in "$DEST"/backup-*.tar.gz.age; do
  [ -e "$f" ] || continue
  base="$(basename "$f")"
  if [[ "$base" =~ ^backup-([0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4})-(daily|weekly|monthly)(-[A-Za-z0-9_-]+)?\.tar\.gz\.age$ ]]; then
    printf '%s %s %s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "$f" >>"$LIST"
  fi
done
sort -r -o "$LIST" "$LIST"

TO_DELETE="$(mktemp)" || { echo "retention FAIL reason=tmp"; exit 1; }
trap 'rm -f "$LIST" "$TO_DELETE"' EXIT
KEPT=0

PLAN="$(mktemp)" || { echo "retention FAIL reason=tmp"; exit 1; }
trap 'rm -f "$LIST" "$TO_DELETE" "$PLAN"' EXIT
while read -r ts kind path; do
  [ -n "$ts" ] || continue
  if [[ "${ts:0:10}" > "$CUTOFF" ]]; then
    printf 'KEEP %s (%s)\n' "$(basename "$path")" "$kind" >>"$PLAN"
    KEPT=$((KEPT + 1))
  else
    printf 'DELETE %s (%s)\n' "$(basename "$path")" "$kind" >>"$PLAN"
    printf '%s\n' "$path" >>"$TO_DELETE"
  fi
done <"$LIST"

# Plan zawsze najpierw na stdout i do logu, usuwanie dopiero potem.
cat "$PLAN"
while IFS= read -r line; do rlog "INFO" "$line"; done <"$PLAN"

# Polityka: brak świeżej kopii to naruszenie tylko w trybie pełnym.
if [ "${RETENTION_REQUIRE_FULL:-0}" = "1" ] && [ "$KEPT" -eq 0 ]; then
  rlog "ERROR" "naruszenie polityki: brak kopii z ostatnich $KEEP_DAYS dni"
  echo "retention FAIL reason=policy-violation kept=0 keep-days=$KEEP_DAYS"
  exit 2
fi

DELETED=0
if [ "$DRY_RUN" = "1" ]; then
  rlog "INFO" "dry-run: nic nie usunięto (kept=$KEPT)"
  echo "retention OK kept=$KEPT deleted=0 dry-run=yes"
  exit 0
fi

while IFS= read -r path; do
  [ -n "$path" ] || continue
  case "$path" in
    "$DEST"/backup-*.tar.gz.age) ;;
    *) rlog "ERROR" "poza wzorcem, pomijam: $path"; continue ;;
  esac
  if rm -f "$path" 2>/dev/null && [ ! -e "$path" ]; then
    DELETED=$((DELETED + 1))
  else
    rlog "ERROR" "nie usunięto: $path"
    echo "retention FAIL reason=delete-failed"
    exit 1
  fi
done <"$TO_DELETE"

rlog "INFO" "koniec: kept=$KEPT deleted=$DELETED"
echo "retention OK kept=$KEPT deleted=$DELETED dry-run=no"
