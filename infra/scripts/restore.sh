#!/usr/bin/env bash
# restore.sh — odtworzenie backupu (D-16/D-17).
# Użycie: restore.sh <plik.tar.gz.age|katalog> --dest KAT [--key PLIK] [--force]
# Klucz: --key, inaczej ${AGE_IDENTITY_FILE:-$HOME/.age/ordynariat.txt}.
# Kody: 0 sukces, 1 błąd (w tym brak klucza — bez wypisywania jego ścieżki).
# Na stdout jedna linia podsumowania; błędy na stderr.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

SRC=""
DEST=""
KEY=""
FORCE=0

usage() {
  echo "Użycie: restore.sh <plik.tar.gz.age|katalog> --dest KAT [--key PLIK] [--force]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dest) DEST="${2:?brak wartości --dest}"; shift 2 ;;
    --dest=*) DEST="${1#--dest=}"; shift ;;
    --key) KEY="${2:?brak wartości --key}"; shift 2 ;;
    --key=*) KEY="${1#--key=}"; shift ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --*) echo "restore.sh: nieznany argument: $1" >&2; usage >&2; exit 1 ;;
    *) if [ -z "$SRC" ]; then SRC="$1"; else echo "restore.sh: za dużo źródeł: $1" >&2; usage >&2; exit 1; fi; shift ;;
  esac
done

[ -n "$SRC" ] || { echo "restore.sh: BŁĄD: podaj plik .age albo katalog backupu" >&2; usage >&2; exit 1; }
[ -n "$DEST" ] || { echo "restore.sh: BŁĄD: podaj --dest KAT" >&2; usage >&2; exit 1; }
[ -e "$SRC" ] || { echo "restore.sh: BŁĄD: źródło nie istnieje" >&2; exit 1; }

# --force kasuje zawartość celu — nigdy nie pozwól wskazać katalogu systemowego
# ani repozytorium (pomyłka byłaby nieodwracalna).
DEST_ABS="$(realpath -m "$DEST" 2>/dev/null || printf '%s' "$DEST")"
case "$DEST_ABS" in
  /|"$HOME"|"$REPO_ROOT") echo "restore.sh: BŁĄD: odmawiam użycia $DEST_ABS jako celu" >&2; exit 1 ;;
esac

mkdir -p "$DEST" || { echo "restore.sh: BŁĄD: nie utworzę katalogu docelowego" >&2; exit 1; }
if [ -n "$(ls -A "$DEST" 2>/dev/null)" ] && [ "$FORCE" -ne 1 ]; then
  echo "restore.sh: BŁĄD: katalog docelowy niepusty (użyj --force)" >&2
  exit 1
fi

if [ -f "$SRC" ]; then
  # Plik zaszyfrowany — potrzebny klucz prywatny (ścieżki nie wypisujemy).
  if [ -z "$KEY" ]; then
    KEY="${AGE_IDENTITY_FILE:-$HOME/.age/ordynariat.txt}"
  fi
  if [ ! -f "$KEY" ]; then
    echo "restore.sh: BŁĄD: brak pliku klucza prywatnego (podaj --key PLIK)" >&2
    exit 1
  fi
  command -v age >/dev/null 2>&1 || { echo "restore.sh: BŁĄD: brak narzędzia age" >&2; exit 1; }
  STAGE="$(mktemp -d)" || { echo "restore.sh: BŁĄD: brak katalogu tymczasowego" >&2; exit 1; }
  if ! age --decrypt --identity "$KEY" "$SRC" 2>/dev/null | tar -xzf - -C "$STAGE" 2>/dev/null; then
    rm -rf "$STAGE"
    echo "restore.sh: BŁĄD: odszyfrowanie lub rozpakowanie nie powiodło się" >&2
    exit 1
  fi
  # Archiwum ma jeden katalog nadrzędny — spłaszczamy, żeby data.db trafiła do DEST.
  if [ ! -f "$STAGE/data.db" ]; then
    entries=("$STAGE"/*)
    if [ "${#entries[@]}" -eq 1 ] && [ -d "${entries[0]}" ]; then
      mv "${entries[0]}" "$STAGE/__top"
      mv "$STAGE/__top"/* "$STAGE/" 2>/dev/null || true
      mv "$STAGE"/__top/.* "$STAGE/" 2>/dev/null || true
      rmdir "$STAGE/__top" 2>/dev/null || true
    fi
  fi
  if [ ! -f "$STAGE/data.db" ] && [ ! -f "$STAGE/manifest.json" ]; then
    rm -rf "$STAGE"
    echo "restore.sh: BŁĄD: archiwum nie zawiera backupu (brak data.db i manifestu)" >&2
    exit 1
  fi
  if [ "$FORCE" -eq 1 ]; then
    find "$DEST" -mindepth 1 -delete 2>/dev/null || true
  fi
  cp -a "$STAGE/." "$DEST/" || { rm -rf "$STAGE"; echo "restore.sh: BŁĄD: kopiowanie do celu" >&2; exit 1; }
  rm -rf "$STAGE"
elif [ -d "$SRC" ]; then
  if [ "$FORCE" -eq 1 ]; then
    find "$DEST" -mindepth 1 -delete 2>/dev/null || true
  fi
  cp -a "$SRC/." "$DEST/" || { echo "restore.sh: BŁĄD: kopiowanie do celu" >&2; exit 1; }
else
  echo "restore.sh: BŁĄD: źródło nie jest plikiem ani katalogiem" >&2
  exit 1
fi

chmod 700 "$DEST" 2>/dev/null || true

if [ -f "$DEST/data.db" ]; then
  CHECK="$(sqlite3 "$DEST/data.db" 'PRAGMA integrity_check;' 2>/dev/null || true)"
  if [ "$CHECK" != "ok" ]; then
    echo "restore.sh: BŁĄD: odtworzona baza nie przechodzi integrity_check" >&2
    exit 1
  fi
fi

echo "restore OK dest=$DEST integrity=ok"
