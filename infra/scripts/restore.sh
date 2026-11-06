#!/usr/bin/env bash
# restore.sh — odtworzenie backupu (D-16/D-17).
# Użycie: restore.sh <plik.tar.gz.age|katalog> (--dest KAT | --volume NAZWA) [--key PLIK] [--force]
# Klucz: --key, inaczej ${AGE_IDENTITY_FILE:-$HOME/.age/ordynariat.txt}.
# --volume przywraca do nazwanego wolumenu Docker (np. pb_data): zatrzymuje
# kontenery używające wolumenu, podmienia dane, ustawia właściciela 1000:1000
# i czeka na healthcheck. Wymaga Dockera i obrazu RESTORE_HELPER_IMAGE.
# Kody: 0 sukces, 1 błąd (w tym brak klucza — bez wypisywania jego ścieżki).
# Na stdout jedna linia podsumowania; błędy na stderr.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

SRC=""
DEST=""
VOLUME=""
KEY=""
FORCE=0
HELPER_IMAGE="${RESTORE_HELPER_IMAGE:-alpine:3.21}"

usage() {
  echo "Użycie: restore.sh <plik.tar.gz.age|katalog> (--dest KAT | --volume NAZWA) [--key PLIK] [--force]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dest) DEST="${2:?brak wartości --dest}"; shift 2 ;;
    --dest=*) DEST="${1#--dest=}"; shift ;;
    --volume) VOLUME="${2:?brak wartości --volume}"; shift 2 ;;
    --volume=*) VOLUME="${1#--volume=}"; shift ;;
    --key) KEY="${2:?brak wartości --key}"; shift 2 ;;
    --key=*) KEY="${1#--key=}"; shift ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --*) echo "restore.sh: nieznany argument: $1" >&2; usage >&2; exit 1 ;;
    *) if [ -z "$SRC" ]; then SRC="$1"; else echo "restore.sh: za dużo źródeł: $1" >&2; usage >&2; exit 1; fi; shift ;;
  esac
done

[ -n "$SRC" ] || { echo "restore.sh: BŁĄD: podaj plik .age albo katalog backupu" >&2; usage >&2; exit 1; }
if [ -n "$DEST" ] && [ -n "$VOLUME" ]; then
  echo "restore.sh: BŁĄD: podaj --dest albo --volume, nie oba" >&2
  exit 1
fi
if [ -z "$DEST" ] && [ -z "$VOLUME" ]; then
  echo "restore.sh: BŁĄD: podaj --dest KAT albo --volume NAZWA" >&2
  usage >&2
  exit 1
fi
[ -e "$SRC" ] || { echo "restore.sh: BŁĄD: źródło nie istnieje" >&2; exit 1; }

STAGE=""
cleanup() {
  if [ -n "$STAGE" ]; then rm -rf "$STAGE"; fi
}
trap cleanup EXIT

# Rozpakowanie poza celem: celem wolumenu nie da się sprawdzić na hoście,
# a częściowo odtworzonych danych nie chcemy pokazywać API.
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
    echo "restore.sh: BŁĄD: odszyfrowanie lub rozpakowanie nie powiodło się" >&2
    exit 1
  fi
  # Archiwum ma jeden katalog nadrzędny — spłaszczamy, żeby data.db trafiła do celu.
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
    echo "restore.sh: BŁĄD: archiwum nie zawiera backupu (brak data.db i manifestu)" >&2
    exit 1
  fi
  SOURCE_DIR="$STAGE"
elif [ -d "$SRC" ]; then
  SOURCE_DIR="$SRC"
else
  echo "restore.sh: BŁĄD: źródło nie jest plikiem ani katalogiem" >&2
  exit 1
fi

# Integralność sprawdzamy PRZED podmianą danych w wolumenie/katalogu.
COUNTS=""
if [ -f "$SOURCE_DIR/data.db" ]; then
  CHECK="$(sqlite3 "$SOURCE_DIR/data.db" 'PRAGMA integrity_check;' 2>/dev/null || true)"
  if [ "$CHECK" != "ok" ]; then
    echo "restore.sh: BŁĄD: odtworzona baza nie przechodzi integrity_check" >&2
    exit 1
  fi
  for t in users pilgrimages participants; do
    if [ "$(sqlite3 "$SOURCE_DIR/data.db" "SELECT name FROM sqlite_master WHERE type='table' AND name='$t';" 2>/dev/null || true)" = "$t" ]; then
      n="$(sqlite3 "$SOURCE_DIR/data.db" "SELECT COUNT(*) FROM \"$t\";" 2>/dev/null || true)"
      COUNTS="$COUNTS $t=${n:-?}"
    fi
  done
  COUNTS="$(printf '%s' "$COUNTS" | sed 's/^ //;s/ /,/g')"
  [ -n "$COUNTS" ] || COUNTS="brak-tabel"
fi

if [ -n "$VOLUME" ]; then
  command -v docker >/dev/null 2>&1 || { echo "restore.sh: BŁĄD: brak narzędzia docker" >&2; exit 1; }
  docker volume inspect "$VOLUME" >/dev/null 2>&1 || {
    echo "restore.sh: BŁĄD: wolumen $VOLUME nie istnieje (utwórz: docker volume create $VOLUME)" >&2
    exit 1
  }
  nonempty="$(docker run --rm -v "$VOLUME:/data" "$HELPER_IMAGE" sh -c '[ -n "$(ls -A /data)" ] && echo nonempty' 2>/dev/null || true)"
  if [ "$nonempty" = "nonempty" ] && [ "$FORCE" -ne 1 ]; then
    echo "restore.sh: BŁĄD: wolumen niepusty (użyj --force)" >&2
    exit 1
  fi

  # Zatrzymaj wszystko, co trzyma wolumen (api), żeby nie pisało w trakcie kopiowania.
  STOPPED=()
  while IFS= read -r cid; do
    [ -n "$cid" ] && STOPPED+=("$cid")
  done < <(docker ps -q --filter "volume=$VOLUME")
  if [ "${#STOPPED[@]}" -gt 0 ]; then
    echo "restore.sh: zatrzymuję kontenery używające wolumenu $VOLUME" >&2
    if ! docker stop "${STOPPED[@]}" >/dev/null; then
      echo "restore.sh: BŁĄD: nie udało się zatrzymać kontenerów — nic nie zmieniono" >&2
      exit 1
    fi
  fi

  # Strumień tar zamiast montowania ścieżki hosta — działa też na Docker Desktop.
  if ! tar -C "$SOURCE_DIR" -cf - . \
    | docker run --rm -i -v "$VOLUME:/data" "$HELPER_IMAGE" sh -c \
      'set -e; find /data -mindepth 1 -delete; tar -xf - -C /data; chown -R 1000:1000 /data'; then
    echo "restore.sh: BŁĄD: kopiowanie do wolumenu $VOLUME nie powiodło się." >&2
    echo "restore.sh: API pozostaje zatrzymane — sprawdź dane przed ręcznym startem." >&2
    exit 1
  fi

  if [ "${#STOPPED[@]}" -gt 0 ]; then
    if ! docker start "${STOPPED[@]}" >/dev/null; then
      echo "restore.sh: BŁĄD: dane odtworzone, ale nie udało się uruchomić kontenerów" >&2
      exit 1
    fi
    waited=0
    while :; do
      all_healthy=1
      for cid in "${STOPPED[@]}"; do
        state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || echo unknown)"
        case "$state" in
          healthy|running) ;;
          *) all_healthy=0 ;;
        esac
      done
      [ "$all_healthy" -eq 1 ] && break
      waited=$((waited + 5))
      if [ "$waited" -ge 120 ]; then
        echo "restore.sh: BŁĄD: dane odtworzone, ale API nie jest healthy po 120 s" >&2
        exit 1
      fi
      sleep 5
    done
  fi

  echo "restore OK volume=$VOLUME integrity=ok counts=[$COUNTS]"
else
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
  if [ "$FORCE" -eq 1 ]; then
    find "$DEST" -mindepth 1 -delete 2>/dev/null || true
  fi
  cp -a "$SOURCE_DIR/." "$DEST/" || { echo "restore.sh: BŁĄD: kopiowanie do celu" >&2; exit 1; }

  chmod 700 "$DEST" 2>/dev/null || true
  # API w kontenerze działa jako UID 1000 (Dockerfile: adduser -u 1000).
  if [ "$(id -u)" -eq 0 ]; then
    chown -R 1000:1000 "$DEST" 2>/dev/null || {
      echo "restore.sh: BŁĄD: nie udało się ustawić właściciela 1000:1000" >&2
      exit 1
    }
  else
    echo "restore.sh: ostrzeżenie: uruchom jako root, żeby ustawić właściciela 1000:1000" >&2
  fi

  if [ -f "$DEST/data.db" ]; then
    CHECK="$(sqlite3 "$DEST/data.db" 'PRAGMA integrity_check;' 2>/dev/null || true)"
    if [ "$CHECK" != "ok" ]; then
      echo "restore.sh: BŁĄD: odtworzona baza nie przechodzi integrity_check" >&2
      exit 1
    fi
  fi

  echo "restore OK dest=$DEST integrity=ok counts=[$COUNTS]"
fi
