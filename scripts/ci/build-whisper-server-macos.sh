#!/usr/bin/env bash
# Buduje `whisper-server` dla macOS (Apple Silicon), bo whisper.cpp go nie wydaje (ADR-0140).
# Jeden plik bez bibliotek obok; liczy na karcie (Metal), a z `--no-gpu` na procesorze.
#
# Użycie: scripts/ci/build-whisper-server-macos.sh <plik wynikowy>
set -euo pipefail

# Wydanie b5907, to samo co silniki dla Windows i Linuksa w apps/broadcaster/src/models.rs.
COMMIT=5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec

out="${1:?podaj plik wynikowy}"
mkdir -p "$(dirname "$out")"
out="$(cd "$(dirname "$out")" && pwd)/$(basename "$out")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git init -q "$work/src"
cd "$work/src"
git fetch -q --depth 1 https://github.com/ggml-org/whisper.cpp "$COMMIT"
git checkout -q FETCH_HEAD

# GGML_NATIVE=OFF: program ma działać na każdym układzie Apple, a nie tylko na maszynie budującej.
cmake -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES=arm64 \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=11.0 \
  -DBUILD_SHARED_LIBS=OFF \
  -DGGML_NATIVE=OFF \
  -DGGML_METAL=ON \
  -DGGML_METAL_EMBED_LIBRARY=ON \
  -DGGML_OPENMP=OFF \
  -DWHISPER_BUILD_TESTS=OFF
cmake --build build --target whisper-server -j "$(sysctl -n hw.logicalcpu)"

cp build/bin/whisper-server "$out"
# Biblioteki spoza systemu nie istniałyby na komputerze użytkownika.
if otool -L "$out" | tail -n +2 | grep -vE '^\s+(/usr/lib/|/System/)'; then
  echo "whisper-server wymaga bibliotek spoza systemu" >&2
  exit 1
fi
echo "OK $out"
