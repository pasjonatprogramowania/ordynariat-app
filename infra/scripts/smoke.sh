#!/usr/bin/env bash
# Smoke test po wdrożeniu (D-10).
# Użycie: bash infra/scripts/smoke.sh [base_url]
# Domyślny base_url: http://localhost:8080
set -euo pipefail

# Podstawa adresu — parametr albo zmienna BASE_URL, albo localhost.
BASE_URL="${1:-${BASE_URL:-http://localhost:8080}}"
# Usuń końcowy ukośnik, żeby konkatenacja ścieżek była przewidywalna.
BASE_URL="${BASE_URL%/}"

PASS_COUNT=0

# Staging jest chroniony Basic Auth (D-13). Smoke test musi przejść przez
# logowanie, inaczej każdy krok poza /healthz dostaje 401. Wartość w formacie
# "użytkownik:hasło"; ustawiana tylko na stagingu/ćwiczeniu, nigdy na produkcji.
SMOKE_AUTH="${SMOKE_AUTH:-}"
# Tryb read-only (domyślnie): smoke nie mutuje bazy. OTP tylko jawnie
# SMOKE_OTP=1 — staging/feature flag; produkcja zawsze read-only.
SMOKE_OTP="${SMOKE_OTP:-0}"
# Unikalny adres na każdy przebieg: limit OTP jest liczony per e-mail, więc
# stały adres powodował 429 przy drugim smoke teście (np. po deployu) i fałszywy
# rollback. Domena example.com jest zarezerwowana (ADR-0010).
SMOKE_EMAIL="${SMOKE_EMAIL:-smoke-$(date -u +%Y%m%dT%H%M%S)-$$@example.com}"

auth_curl() {
  if [ -n "$SMOKE_AUTH" ]; then
    curl -u "$SMOKE_AUTH" "$@"
  else
    curl "$@"
  fi
}

# Jeden krok: nazwa, oczekiwany kod, rzeczywisty kod.
# Przy pierwszym błędzie wypisuje FAIL i kończy kodem 1.
report() {
  local name="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then
    PASS_COUNT=$((PASS_COUNT + 1))
    echo "PASS: ${name} (HTTP ${actual})"
  else
    echo "FAIL: ${name} — oczekiwano HTTP ${expected}, otrzymano HTTP ${actual}" >&2
    echo "Podsumowanie: ${PASS_COUNT} kroków PASS, 1 krok FAIL (${name})." >&2
    exit 1
  fi
}

# Zwraca sam kod HTTP albo "curl_error:<kod>" przy błędzie połączenia/timeout.
# Limity: max 10 s na krok (wymóg D-10).
check() {
  local code
  code=$(auth_curl -fsS --max-time 10 -o /dev/null -w '%{http_code}' "$@" 2>/dev/null) || {
    echo "curl_error:$?"
    return 0
  }
  echo "$code"
}

echo "Smoke test: ${BASE_URL}"

# 1. Healthcheck reverse proxy.
CODE=$(check "${BASE_URL}/healthz")
report "GET /healthz" "200" "$CODE"

# 2. Strona główna aplikacji pielgrzyma + znacznik montowania SPA.
BODY=$(auth_curl -fsS --max-time 10 "${BASE_URL}/" 2>/dev/null) || {
  echo "FAIL: GET / — błąd połączenia lub timeout" >&2
  exit 1
}
case "$BODY" in
  *'<div id="app">'*)
    PASS_COUNT=$((PASS_COUNT + 1))
    echo "PASS: GET / zawiera <div id=\"app\">"
    ;;
  *)
    echo 'FAIL: GET / — brak <div id="app"> w treści' >&2
    exit 1
    ;;
esac

# 3. Panel organizatora.
CODE=$(check "${BASE_URL}/admin/")
report "GET /admin/" "200" "$CODE"

# 4. Głęboki link — fallback SPA (Caddy serwuje index zamiast 404).
CODE=$(check "${BASE_URL}/spiewnik/barka")
report "GET /spiewnik/barka (fallback SPA)" "200" "$CODE"

# 5. Healthcheck API + nagłówek Content-Type JSON.
API_HEADERS=$(auth_curl -fsS --max-time 10 -D - -o /dev/null "${BASE_URL}/api/health" 2>/dev/null) || {
  echo "FAIL: GET /api/health — błąd połączenia lub timeout" >&2
  exit 1
}
API_CODE=$(printf '%s' "$API_HEADERS" | head -n 1 | awk '{print $2}')
report "GET /api/health" "200" "$API_CODE"
case "$API_HEADERS" in
  *[Cc]ontent-[Tt]ype:*application/json*)
    PASS_COUNT=$((PASS_COUNT + 1))
    echo "PASS: GET /api/health ma Content-Type JSON"
    ;;
  *)
    echo "FAIL: GET /api/health — brak Content-Type application/json" >&2
    exit 1
    ;;
esac

# 6. Panel diagnostyczny PocketBase zablokowany publicznie (D-04).
CODE=$(auth_curl -s --max-time 10 -o /dev/null -w '%{http_code}' "${BASE_URL}/_/") || CODE="curl_error:$?"
report "GET /_/ (blokada panelu)" "404" "$CODE"

# 7. Żądanie kodu OTP — tylko gdy SMOKE_OTP=1. Na produkcji ten krok jest
# pomijany (read-only): awaria SMTP nie może cofać zdrowego wdrożenia.
# PocketBase 0.40.5 zwraca 200 { otpId } (potwierdzone na żywym stosie;
# docs/architecture/auth-kontrakt.md § 3). 204 dopuszczamy jako alternatywę.
# W obu przypadkach odpowiedź NIE może zawierać kodu OTP.
if [ "$SMOKE_OTP" = "1" ]; then
  # Nagłówek Content-Type jest wymagany, żeby PocketBase sparsował JSON.
  OTP_RESPONSE=$(auth_curl -s --max-time 10 -w '\n%{http_code}' \
    -X POST "${BASE_URL}/api/collections/users/request-otp" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"${SMOKE_EMAIL}\"}") || OTP_CODE="curl_error:$?"
  OTP_CODE=$(printf '%s' "$OTP_RESPONSE" | tail -n 1)
  OTP_BODY=$(printf '%s' "$OTP_RESPONSE" | sed '$d')
  if [ "$OTP_CODE" = "204" ]; then
    PASS_COUNT=$((PASS_COUNT + 1))
    echo "PASS: POST request-otp (HTTP 204)"
  elif [ "$OTP_CODE" = "200" ] && printf '%s' "$OTP_BODY" | grep -q '"otpId"' && ! printf '%s' "$OTP_BODY" | grep -q '"code"'; then
    PASS_COUNT=$((PASS_COUNT + 1))
    echo "PASS: POST request-otp (HTTP 200, otpId bez kodu OTP)"
  else
    # 400/429 oznacza błąd walidacji lub limit — to FAIL (nie maskujemy go).
    echo "FAIL: POST request-otp — oczekiwano 200 {otpId} lub 204, otrzymano HTTP ${OTP_CODE}: ${OTP_BODY}" >&2
    echo "Podsumowanie: ${PASS_COUNT} kroków PASS, 1 krok FAIL (request-otp)." >&2
    exit 1
  fi
else
  echo "SKIP: POST request-otp (SMOKE_OTP!=1 — tryb read-only)"
fi

# 8. Lista pieśni przez publiczne API.
CODE=$(check "${BASE_URL}/api/collections/songs/records")
report "GET /api/collections/songs/records" "200" "$CODE"

echo "Podsumowanie: ${PASS_COUNT} kroków PASS, 0 FAIL. Smoke test zielony."
