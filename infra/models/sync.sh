#!/bin/sh
# Lustro modeli (ADR-0082): dociąga z Hugging Face pliki z manifest.txt, których
# brak w katalogu danych. Pliki już obecne są pomijane (wczytane z dysku).
# Pobieranie do <plik>.part i zmiana nazwy po sukcesie — Caddy nie serwuje .part,
# więc aplikacja nadawcy nigdy nie dostanie połowy pliku. Wznowienie przez `wget -c`.
# Wiersz manifestu: <repo> <plik> [rewizja]; rewizja inna niż main trafia do <repo>@<rewizja>/.
# Użycie: sync.sh [manifest] [katalog danych]
set -u
if [ "${MODELS_SYNC_ENABLED:-true}" = "false" ] || [ "${MODELS_SYNC_ENABLED:-true}" = "0" ]; then
  echo "lustro modeli: synchronizacja wyłączona (MODELS_SYNC_ENABLED=${MODELS_SYNC_ENABLED})"
  exit 0
fi
MANIFEST="${1:-/models/manifest.txt}"
DATA="${2:-/models/data}"
HF="${HF_ENDPOINT:-https://huggingface.co}"
failed=0

while read -r repo file rev || [ -n "$repo" ]; do
  case "$repo" in '' | '#'*) continue ;; esac
  rev="${rev:-main}"
  case "$repo$file$rev" in *..*) echo "pomijam niebezpieczną ścieżkę: $repo $file"; continue ;; esac
  dir="$repo"
  [ "$rev" = main ] || dir="$repo@$rev"
  target="$DATA/$dir/$file"
  [ -s "$target" ] && continue
  mkdir -p "$(dirname "$target")"
  echo "pobieram $dir/$file"
  if wget -q -c -O "$target.part" "$HF/$repo/resolve/$rev/$file"; then
    mv "$target.part" "$target"
  else
    echo "błąd pobierania $repo/$file (spróbuję przy następnym starcie)"
    failed=1
  fi
done < "$MANIFEST"

echo "lustro modeli: synchronizacja zakończona (błędy: $failed)"
exit "$failed"
