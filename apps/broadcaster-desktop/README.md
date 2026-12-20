# Aplikacja nadawcy (desktop)

Okno Tauri 2 do ustawiania transmisji tłumaczenia mszy (ADR-0109, część E zadania #583). Rdzeń potoku jest w `apps/broadcaster`; ta aplikacja jest osobnym podprojektem i uruchamia się niezależnie od serwera.

## Co jest teraz

- okno z ustawieniami: źródło dźwięku (mikrofon / USB / jack), tłumaczenie (głos tłumacza / maszynowe lokalne / maszynowe online), dystrybucja (serwer / tunel Cloudflare),
- ustawienia zapisywane w katalogu konfiguracji systemu (`settings.json`), walidowane enumami w Rust,
- instalatory dla Windows, Linux i macOS budowane po każdym merge do `master` (workflow `broadcaster-desktop-release.yml`, macOS bez podpisu).

Potok (przechwytywanie dźwięku, silniki, strumień) jest w budowie — kolejne issues części E.

## Uruchomienie

Wymagania: Rust stable oraz zależności Tauri dla systemu (Windows: WebView2, Linux: WebKitGTK 4.1).

```bash
cd apps/broadcaster-desktop
npx @tauri-apps/cli@2 dev
```

## Budowa

```bash
cd apps/broadcaster-desktop
npx @tauri-apps/cli@2 build
```

## Testy

```bash
cd apps/broadcaster-desktop/src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Wydania

Po merge do `master` workflow buduje instalatory i publikuje je jako prerelease z tagiem `broadcaster-desktop-v<wersja>-build.<run_number>`. macOS i Windows są bez podpisu — przy pierwszym uruchomieniu system poprosi o potwierdzenie.
