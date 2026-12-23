#!/usr/bin/env bash
# Instaluje pakiety apt z twardym limitem czasu i ponawianiem (#749).
# Bardzo wolne lustro Ubuntu potrafi zawiesić apt na wiele minut, dlatego każda
# próba jest ubijana przez timeout, a nieudane próby są powtarzane. Brak
# danych przerywa Acquire::http::Timeout (15 s na próbę pobrania pliku); limit próby jest dłuższy, bo wolne
# pobieranie ma dojść do końca, a pobrane pakiety zostają dla następnej próby (#788).
#
# Użycie: apt-install.sh PAKIET...
# Zmienne: APT_ATTEMPT_SECONDS - limit jednej próby w sekundach (domyślnie 240).
set -euo pipefail

readonly MAX_ATTEMPTS=3
readonly ATTEMPT_SECONDS="${APT_ATTEMPT_SECONDS:-240}"
# Limit naprawy dpkg - jedyne polecenie poza run_apt, które mogłoby się zawiesić.
readonly REPAIR_TIMEOUT_SECONDS=15

if [[ $# -eq 0 ]]; then
  echo "Użycie: $0 PAKIET..." >&2
  exit 2
fi

# Walidacja nazw pakietów: tylko bezpieczne znaki, bez eval.
packages=()
for package in "$@"; do
  if [[ ! "$package" =~ ^[a-z0-9][a-z0-9+.-]*$ ]]; then
    echo "::error::Nieprawidłowa nazwa pakietu: $package" >&2
    exit 2
  fi
  packages+=("$package")
done

# sudo tylko poza rootem; timeout jest wtedy dzieckiem sudo i ubija apt, nie sudo.
if [[ "$(id -u)" -eq 0 ]]; then
  SUDO=()
else
  SUDO=(sudo)
fi

# Pakiety już zainstalowane: kończymy od razu, bez sieci.
missing=()
for package in "${packages[@]}"; do
  status="$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null || true)"
  if [[ "$status" != *"install ok installed"* ]]; then
    missing+=("$package")
  fi
done

if [[ ${#missing[@]} -eq 0 ]]; then
  echo "Wszystkie pakiety już zainstalowane: ${packages[*]}"
  exit 0
fi

run_apt() {
  local limit="$1"
  shift
  "${SUDO[@]}" timeout -k 5 "$limit" env DEBIAN_FRONTEND=noninteractive apt-get \
    -o Acquire::Retries=2 \
    -o Acquire::http::Timeout=15 \
    -o Acquire::https::Timeout=15 \
    -o DPkg::Lock::Timeout=30 \
    "$@"
}

try_install() {
  local started=$SECONDS
  # Update najpierw; bez niego instalacja i tak padnie.
  run_apt "$ATTEMPT_SECONDS" update || return 1
  # Reszta limitu dla instalacji, żeby cała próba była ograniczona czasowo.
  local left=$(( ATTEMPT_SECONDS - (SECONDS - started) ))
  if (( left < 1 )); then
    left=1
  fi
  run_apt "$left" install -y --no-install-recommends "${missing[@]}"
}

for (( attempt = 1; attempt <= MAX_ATTEMPTS; attempt++ )); do
  if try_install; then
    echo "Pakiety zainstalowane: ${missing[*]}"
    exit 0
  fi
  if (( attempt < MAX_ATTEMPTS )); then
    echo "Próba ${attempt}/${MAX_ATTEMPTS} nie powiodła się - naprawiam dpkg i próbuję ponownie..." >&2
    # Przerwany w połowie dpkg zostaje w stanie częściowej konfiguracji.
    # timeout nie obejmuje dpkg, które apt uruchamia we własnej sesji; kolejna próba czeka wtedy na blokadę przez DPkg::Lock::Timeout.
    "${SUDO[@]}" timeout -k 5 "$REPAIR_TIMEOUT_SECONDS" env DEBIAN_FRONTEND=noninteractive dpkg --configure -a || true
  fi
done

echo "::error::Nie udało się zainstalować pakietów po ${MAX_ATTEMPTS} próbach: ${missing[*]}" >&2
exit 1
