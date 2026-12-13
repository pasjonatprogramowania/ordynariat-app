# Lustro modeli (ADR-0081)

Pliki modeli (tłumacz, msza na żywo, asystent) serwowane z naszego serwera pod `/models/*`.
Przeglądarka mierzy szybkość lustra i Hugging Face i pobiera z szybszego; brak pliku w lustrze =
pobranie z Hugging Face.

| Plik           | Rola                                                                                |
| -------------- | ----------------------------------------------------------------------------------- |
| `manifest.txt` | lista plików: `<repozytorium> <plik>` (gałąź `main`); pierwszy wpis to plik pomiaru |
| `sync.sh`      | dociąga brakujące pliki do `data/` (wznowienie, `.part` → zmiana nazwy po sukcesie) |
| `data/`        | pliki modeli, poza gitem                                                            |

## Działanie

`docker compose up` uruchamia usługę `models`: pliki obecne w `data/` są używane od razu,
brakujące są pobierane z Hugging Face, po czym usługa kończy pracę. Caddy serwuje `data/` pod
`/models/*` (pliki `.part` dają 404). Nic nie trzeba robić ręcznie.

Postęp: `docker compose logs -f models`.

## Zmiana modelu

1. Dopisz pliki do `manifest.txt` (te, które aplikacja pobiera: `config.json`,
   `generation_config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/<wagi>.onnx` i
   ewentualne `*.onnx_data`).
2. `docker compose up -d models` — dociągnie nowe pliki.

Pliki można też skopiować ręcznie do `data/<repozytorium>/<plik>`; `sync.sh` je pominie.
Licencje modeli muszą pozwalać na redystrybucję (ADR-0064: MIT, Apache-2.0, BSD, ISC).
