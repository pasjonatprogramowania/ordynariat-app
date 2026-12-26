#!/usr/bin/env bash
# Sprawdza paczkę nadawcy dla macOS i uruchamia ją (ADR-0140).
# Użycie: scripts/ci/check-macos-app.sh <Nadawca.app>
set -euo pipefail

app="${1:?podaj ścieżkę .app}"
fail() {
  echo "BŁĄD: $1" >&2
  exit 1
}

plutil -extract NSMicrophoneUsageDescription raw "$app/Contents/Info.plist" | grep -q mikrofon ||
  fail "brak opisu użycia mikrofonu"
codesign --verify --deep --strict --verbose=2 "$app" || fail "podpis paczki jest niepoprawny"
codesign -d --entitlements - --xml "$app" 2>/dev/null | grep -q com.apple.security.device.audio-input ||
  fail "brak uprawnienia do dźwięku"

for program in cloudflared ffmpeg whisper-server; do
  path="$app/Contents/MacOS/$program"
  [ -x "$path" ] || fail "brak programu $program"
  lipo -archs "$path" | grep -q arm64 || fail "$program nie jest dla układów Apple"
done
"$app/Contents/MacOS/cloudflared" --version
"$app/Contents/MacOS/ffmpeg" -hide_banner -version | sed -n 1p
"$app/Contents/MacOS/whisper-server" --help >/dev/null 2>&1 || fail "whisper-server się nie uruchamia"

# Okno ma się otworzyć i działać; awaria przy starcie kończy proces w pierwszych sekundach.
name="$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")"
"$app/Contents/MacOS/$name" >app.log 2>&1 &
pid=$!
for _ in $(seq 15); do
  sleep 1
  kill -0 "$pid" 2>/dev/null || {
    cat app.log
    fail "aplikacja zamknęła się po starcie"
  }
done
kill "$pid"
echo "OK $app"
