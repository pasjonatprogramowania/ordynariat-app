# Noty licencyjne oprogramowania stron trzecich — aplikacja nadawcy (broadcaster-desktop)

Instalatory aplikacji nadawcy (`apps/broadcaster-desktop`) zawierają zewnętrzne programy pomocnicze (sidecary) pobierane według `sidecars-manifest.json` (ADR-0109). Programy te są dystrybuowane jako osobne pliki wykonywalne i uruchamiane jako niezależne procesy systemu operacyjnego — żaden z nich nie jest linkowany statycznie ani dynamicznie z kodem aplikacji.

## 1. cloudflared

Klient tunelu Cloudflare Tunnel (`cloudflared`) służy do udostępniania bezpośredniego strumienia audio w trybie Tunel.

- **Projekt**: Cloudflare Tunnel Client (<https://github.com/cloudflare/cloudflared>)
- **Licencja**: **Apache-2.0** (<https://www.apache.org/licenses/LICENSE-2.0>)
- **Wersja**: `2026.12.2` (Windows, Linux, macOS)
- **Kod źródłowy**: <https://github.com/cloudflare/cloudflared>

## 2. ffmpeg

Program `ffmpeg` odpowiada za kodowanie i re-strumieniowanie dźwięku (m.in. MP3 z `libmp3lame`) podczas transmisji. Jest uruchamiany jako osobny proces pomocniczy przez Tauri (sidecar).

### Wariant dla Windows i Linux (LGPL-2.1-or-later)

- **Źródło binarne**: `FFmpeg-Builds` (<https://github.com/FFmpeg-Builds/FFmpeg-Builds>)
- **Wersja**: `autobuild-2026-12-20-12-53`
- **Konfiguracja**: kompilacja wariantu LGPL
- **Licencja**: **LGPL-2.1-or-later** (<https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html>)
- **Kod źródłowy**: <https://github.com/FFmpeg/FFmpeg> oraz skrypty budowania <https://github.com/FFmpeg-Builds/FFmpeg-Builds>

### Wariant dla macOS (GPL-3.0-or-later)

- **Źródło binarne**: Podpisane statyczne binarki macOS autorstwa Martina Riedla (<https://ffmpeg.martin-riedl.de>)
- **Wersja**: `9.1` (`aarch64-apple-darwin` oraz `x86_64-apple-darwin`)
- **Konfiguracja**: kompilacja statyczna z opcjami `--enable-gpl --enable-version3` (zawiera m.in. `libmp3lame`)
- **Licencja**: **GPL-3.0-or-later** (<https://www.gnu.org/licenses/gpl-3.0.html>)
- **Kod źródłowy**: oficjalne repozytorium projektu FFmpeg: <https://ffmpeg.org/download.html> oraz <https://github.com/FFmpeg/FFmpeg> (tag `n9.1`)

Zgodnie z wymaganiami licencji GPL-3.0-or-later oraz LGPL-2.1-or-later, kod źródłowy bibliotek i binarek FFmpeg używanych w instalatorach jest publicznie dostępny pod wyżej wymienionymi adresami oraz udostępniany na żądanie.

## 3. whisper-server (tylko macOS)

Program rozpoznawania mowy w trybie lokalnym, budowany ze źródeł przez `scripts/ci/build-whisper-server-macos.sh` (ADR-0140).

- **Projekt**: whisper.cpp (<https://github.com/ggml-org/whisper.cpp>)
- **Licencja**: **MIT**, Copyright (c) 2023-2026 The ggml authors (<https://github.com/ggml-org/whisper.cpp/blob/master/LICENSE>)
- **Wersja**: `b5907`
