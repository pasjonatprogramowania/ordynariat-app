#!/usr/bin/env bash
# healthcheck.sh — lokalne sprawdzenie stanu systemu (D-18).
# Kody wyjścia: 0 = ok, 1 = ostrzeżenie, 2 = krytyczny.
# Użycie: infra/scripts/healthcheck.sh
#
# Zmienne środowiskowe (wszystkie opcjonalne):
#   HEALTHCHECK_BASE_URL    bazowy URL API (domyślnie http://127.0.0.1:8090)
#   HEALTHCHECK_THRESHOLDS  ścieżka do thresholds.json
#   HEALTHCHECK_DISK_PATH   monitorowany punkt montowania (domyślnie $BACKUP_DEST albo /)
#   HEALTHCHECK_BACKUP_STATE ścieżka do last-backup.json (domyślnie $BACKUP_DEST/last-backup.json)
#   HEALTHCHECK_CADDY_LOG   log dostępu Caddy w formacie JSON (brak pliku = pominięcie kontroli 5xx)
#   ALERT_EMAIL             adres odbiorcy alertu (wymaga programu `mail`)
#   ALERT_WEBHOOK           URL webhooka do powiadomień (POST JSON)
#
# Alerty zawierają wyłącznie identyfikatory techniczne (nazwa progu, wartość).
# Nigdy nie dołączamy danych osobowych ani kodów OTP (ADR-0010 pkt 9).
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

BASE_URL="${HEALTHCHECK_BASE_URL:-http://127.0.0.1:8090}"
THRESHOLDS="${HEALTHCHECK_THRESHOLDS:-$REPO_ROOT/infra/monitoring/thresholds.json}"
DISK_PATH="${HEALTHCHECK_DISK_PATH:-${BACKUP_DEST:-/}}"
BACKUP_STATE="${HEALTHCHECK_BACKUP_STATE:-${BACKUP_DEST:-/var/backups/ordynariat}/last-backup.json}"
CADDY_LOG="${HEALTHCHECK_CADDY_LOG:-/var/log/caddy/access.log}"

# Odczyt progu z JSON bez jq (grep/sed/awk): wyciąga liczbę przy danym kluczu.
get_threshold() {
  local key="$1" default="$2" value
  value="$(grep -o "\"$key\"[[:space:]]*:[[:space:]]*[0-9][0-9]*" "$THRESHOLDS" 2>/dev/null | grep -o '[0-9][0-9]*$' | head -1)"
  if [ -z "${value:-}" ]; then
    printf '%s' "$default"
  else
    printf '%s' "$value"
  fi
}

UPTIME_CRIT_MIN="$(get_threshold uptimeCriticalMinutes 2)"
DISK_WARN="$(get_threshold diskWarnPercent 15)"
DISK_CRIT="$(get_threshold diskCriticalPercent 5)"
BACKUP_MAX_H="$(get_threshold backupMaxAgeHours 26)"
ERR_RATE_WARN="$(get_threshold errorRateWarnPercent 1)"

state=0 # 0 ok, 1 ostrzeżenie, 2 krytyczny
notes=""

escalate() {
  # $1 = poziom (1|2), $2 = opis
  if [ "$1" -gt "$state" ]; then
    state="$1"
  fi
  if [ -z "$notes" ]; then
    notes="$2"
  else
    notes="$notes; $2"
  fi
}

# (a) Dostępność API: /healthz i /api/health, timeout 3 s.
if ! curl -fsSL --max-time 3 "$BASE_URL/healthz" -o /dev/null 2>/dev/null; then
  escalate 2 "brak odpowiedzi /healthz (limit: brak odpowiedzi przez ${UPTIME_CRIT_MIN} min = krytyczny)"
elif ! curl -fsSL --max-time 3 "$BASE_URL/api/health" -o /dev/null 2>/dev/null; then
  escalate 2 "brak odpowiedzi /api/health"
fi

# (b) Wolne miejsce na dysku (procent wolnego).
if df_output="$(df -Pk "$DISK_PATH" 2>/dev/null | awk 'NR==2 {print $2, $4}')"; then
  set -- $df_output
  total="${1:-0}"
  avail="${2:-0}"
  if [ "$total" -gt 0 ] 2>/dev/null; then
    free_pct=$((avail * 100 / total))
    if [ "$free_pct" -lt "$DISK_CRIT" ]; then
      escalate 2 "wolne miejsce ${free_pct}% < ${DISK_CRIT}% (krytyczny)"
    elif [ "$free_pct" -lt "$DISK_WARN" ]; then
      escalate 1 "wolne miejsce ${free_pct}% < ${DISK_WARN}% (ostrzeżenie)"
    fi
  fi
fi

# (c) Wiek ostatniego backupu (last-backup.json, pole finishedAt w ISO-8601).
if [ ! -f "$BACKUP_STATE" ]; then
  escalate 2 "brak pliku last-backup.json (krytyczny)"
else
  finished="$(grep -o '"finishedAt"[[:space:]]*:[[:space:]]*"[^"]*"' "$BACKUP_STATE" 2>/dev/null | sed -E 's/.*"([^"]+)".*/\1/' | head -1)"
  if [ -z "${finished:-}" ]; then
    escalate 2 "last-backup.json bez pola finishedAt (krytyczny)"
  else
    finished_epoch="$(date -d "$finished" +%s 2>/dev/null || date -u -d "$finished" +%s 2>/dev/null || printf '')"
    if [ -z "$finished_epoch" ]; then
      escalate 2 "last-backup.json: nieprawidłowy format finishedAt (krytyczny)"
    else
      now_epoch="$(date +%s)"
      age_h=$(((now_epoch - finished_epoch) / 3600))
      if [ "$age_h" -gt "$BACKUP_MAX_H" ]; then
        escalate 2 "backup starszy niż ${BACKUP_MAX_H} h (wiek: ${age_h} h, krytyczny)"
      fi
    fi
  fi
  # Jawna kopia danych osobowych to incydent, nie stan przejściowy (S-08).
  encrypted="$(grep -o '"encrypted"[[:space:]]*:[[:space:]]*\(true\|false\)' "$BACKUP_STATE" 2>/dev/null | grep -o 'true\|false' | head -1)"
  if [ -z "${encrypted:-}" ]; then
    escalate 1 "last-backup.json bez pola encrypted (ostrzeżenie)"
  elif [ "$encrypted" = "false" ]; then
    escalate 2 "backup jawny (nieszyfrowany) — krytyczny"
  fi
fi

# (d) Błędy 5xx w logu Caddy (JSON, pole "status"). Brak pliku = brak kontroli.
if [ -f "$CADDY_LOG" ]; then
  total_req="$(grep -c '"status":' "$CADDY_LOG" 2>/dev/null || true)"
  err_5xx="$(grep -o '"status":5[0-9][0-9]' "$CADDY_LOG" 2>/dev/null | wc -l)"
  total_req="$(printf '%s' "$total_req" | tr -dc '0-9')"
  err_5xx="$(printf '%s' "$err_5xx" | tr -dc '0-9')"
  if [ -n "$total_req" ] && [ "$total_req" -gt 0 ] 2>/dev/null; then
    err_rate=$((err_5xx * 100 / total_req))
    if [ "$err_rate" -gt "$ERR_RATE_WARN" ]; then
      escalate 1 "bledy 5xx ${err_rate}% (> ${ERR_RATE_WARN}%, ostrzeżenie)"
    fi
  fi
fi

case "$state" in
  0) label="ok" ;;
  1) label="ostrzezenie" ;;
  *) label="krytyczny" ;;
esac

if [ -z "$notes" ]; then
  notes="wszystkie kontrole zielone"
fi

# Jedna linia podsumowania — bez danych osobowych i OTP, tylko progi i wartości.
echo "STAN: ${label} — ${notes}"

# Alerty (tylko gdy nie ok). Treść: nazwa progu + wartość techniczna.
if [ "$state" -ne 0 ]; then
  alert_text="healthcheck: STAN=${label}; ${notes}"
  if [ -n "${ALERT_EMAIL:-}" ] && command -v mail >/dev/null 2>&1; then
    printf '%s\n' "$alert_text" | mail -s "[ordynariat] healthcheck: ${label}" "$ALERT_EMAIL" 2>/dev/null || true
  fi
  if [ -n "${ALERT_WEBHOOK:-}" ]; then
    curl -fsSL --max-time 10 -X POST -H 'Content-Type: application/json' \
      --data "{\"state\":\"${label}\",\"details\":\"${notes}\"}" \
      "$ALERT_WEBHOOK" -o /dev/null 2>/dev/null || true
  fi
fi

exit "$state"
