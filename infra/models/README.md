# Lustro modeli aplikacji nadawcy (ADR-0106, ADR-0125)

Pliki modeli rozpoznawania mowy, tłumaczenia i głosu serwowane z naszego serwera pod `/models/*`.
Aplikacja nadawcy pobiera je najpierw stąd, jeśli ma ustawiony adres lustra
(`BROADCASTER_MODEL_MIRROR_URL`), a gdy lustro nie odpowiada, z Hugging Face.

| Plik           | Rola                                                                                |
| -------------- | ----------------------------------------------------------------------------------- |
| `manifest.txt` | lista plików: `<repozytorium> <plik> <rewizja>`                                     |
| `sync.sh`      | dociąga brakujące pliki do `data/` (wznowienie, `.part` → zmiana nazwy po sukcesie) |
| `data/`        | pliki modeli, poza gitem                                                            |

## Działanie

`docker compose up` uruchamia usługę `models`: pliki obecne w `data/` są używane od razu,
brakujące są pobierane z Hugging Face, po czym usługa kończy pracę. Caddy serwuje `data/` pod
`/models/*` (pliki `.part` dają 404). Nic nie trzeba robić ręcznie.

Postęp: `docker compose logs -f models`.

## Zmiana modelu

1. Zmień model w `apps/broadcaster/src/models.rs` i ten sam wpis w `manifest.txt` (zgodność sprawdza test).
2. `docker compose up -d models` — dociągnie nowe pliki.

Pliki można też skopiować ręcznie do `data/<repozytorium>@<rewizja>/<plik>`; `sync.sh` je pominie.
Licencje modeli muszą pozwalać na redystrybucję (ADR-0064: MIT, Apache-2.0, BSD, ISC).
