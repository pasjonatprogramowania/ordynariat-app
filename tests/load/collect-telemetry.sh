#!/usr/bin/env bash
# Telemetria stosu podczas testu obciążeniowego (ADR-0111, issue #558).
# Zbiera wyłącznie metryki techniczne - zero danych osobowych.
set -euo pipefail

API_CONTAINER="${API_CONTAINER:-api}"
WAL_PATH="${WAL_PATH:-/pb_data/data.db-wal}"

echo "# Telemetria $(date -u +%Y-%m-%dT%H:%M:%SZ)"

if command -v docker >/dev/null 2>&1; then
  echo "## docker stats"
  docker stats --no-stream || true

  echo "## Otwarte deskryptory plików (PID 1 w kontenerze ${API_CONTAINER})"
  # Opcjonalne: brak kontenera lub narzędzia nie przerywa zbierania.
  docker exec "${API_CONTAINER}" sh -c 'ls /proc/1/fd 2>/dev/null | wc -l' || echo 'niedostępne'
else
  echo '## docker niedostępny - pomijam stats i FD'
fi

echo "## Rozmiar WAL (${WAL_PATH})"
if [ -f "${WAL_PATH}" ]; then
  du -h "${WAL_PATH}" | cut -f1
elif command -v docker >/dev/null 2>&1 && docker exec "${API_CONTAINER}" test -f "${WAL_PATH}"; then
  docker exec "${API_CONTAINER}" du -h "${WAL_PATH}" | cut -f1
else
  echo "brak pliku ${WAL_PATH}"
fi

echo "## Blokady SQLite w logach kontenera ${API_CONTAINER}"
if command -v docker >/dev/null 2>&1; then
  LOGS="$(docker logs "${API_CONTAINER}" 2>&1 || true)"
  echo "database is locked: $(printf '%s\n' "${LOGS}" | grep -c 'database is locked' || true)"
  echo "SQLITE_BUSY: $(printf '%s\n' "${LOGS}" | grep -c 'SQLITE_BUSY' || true)"
else
  echo 'docker niedostępny'
fi
