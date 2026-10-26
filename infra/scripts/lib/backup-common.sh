#!/usr/bin/env bash
# backup-common.sh — wspólne funkcje skryptów backupu (D-15/D-16).
# Tylko definicje, zero efektów ubocznych. Sourcing:
#   source "$(dirname "${BASH_SOURCE[0]}")/lib/backup-common.sh"
# Nie przekazuje się tu sekretów (haseł, tokenów, kluczy) — funkcje
# logujące nie maskują argumentów, więc sekrety nie mogą tu trafić.

# backup_log <plik> <POZIOM> <tekst...> — dopisuje wiersz do logu, nigdy nie psuje skryptu.
backup_log() {
  local log_file="$1" level="$2"
  shift 2
  printf '%s [%s] %s\n' "$(date -u +%FT%TZ)" "$level" "$*" >>"$log_file" 2>/dev/null || true
}

# backup_kind — daily/weekly/monthly wg daty UTC (1. dzień miesiąca → monthly,
# poniedziałek → weekly, reszta → daily). Wypisuje jedno słowo na stdout.
backup_kind() {
  local day dow
  day="$(date -u +%d)"
  dow="$(date -u +%u)"
  if [ "$day" = "01" ]; then
    printf 'monthly'
  elif [ "$dow" = "1" ]; then
    printf 'weekly'
  else
    printf 'daily'
  fi
}

# backup_app_version <repo_root> — pole "version" z package.json, bez jq.
backup_app_version() {
  local root="$1" v=""
  if command -v python3 >/dev/null 2>&1; then
    v="$(python3 -c 'import sys,json;print(json.load(open(sys.argv[1])).get("version",""))' "$root/package.json" 2>/dev/null || true)"
  fi
  if [ -z "$v" ]; then
    v="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$root/package.json" 2>/dev/null | head -1)"
  fi
  printf '%s' "${v:-unknown}"
}

# backup_migration_version <repo_root> — najwyższy prefiks liczbowy plików migracji.
backup_migration_version() {
  local root="$1" best=""
  best="$(ls "$root/apps/api/migrations" 2>/dev/null | grep -o '^[0-9][0-9]*' | sort -n | tail -1 || true)"
  printf '%s' "${best:-unknown}"
}

# backup_sha256 <plik> — suma SHA256 (pusty wynik przy błędzie).
backup_sha256() {
  sha256sum "$1" 2>/dev/null | awk '{print $1}'
}

# backup_fsize <plik> — rozmiar w bajtach.
backup_fsize() {
  stat -c %s "$1" 2>/dev/null || wc -c <"$1" 2>/dev/null | tr -d ' '
}

# backup_json_escape <tekst> — escapuje tekst do wnętrza łańcucha JSON.
backup_json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\n\r\t'
}

# backup_valid_recipient <plik> — wypisuje pierwszy poprawny klucz age1...,
# pomijając komentarze (#) i puste linie; placeholder odrzuca.
backup_valid_recipient() {
  grep -v '^[[:space:]]*#' "$1" 2>/dev/null | grep -o 'age1[0-9a-z]*' | head -1 || true
}
