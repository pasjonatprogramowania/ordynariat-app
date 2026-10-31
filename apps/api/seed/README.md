# Seed pielgrzymki demonstracyjnej (B-12)

`npm run pb:seed` — tworzy lub aktualizuje pielgrzymkę `pielgrzymka-demo-2026`
z danymi z prototypu. Drugie uruchomienie nie duplikuje (klucze naturalne).

Treści (pieśni i modlitwy) pochodzą z rejestru `apps/api/content/catalog.json`
(ADR-0018). 30 pieśni z wydania Mioduszewskiego 1838 jest opublikowanych decyzją
właściciela repo (2026-10-26); akordy i niezależne źródła są do uzupełnienia.
5 pieśni i 5 modlitw z prototypu ma `license_status = unknown` i
`is_published = false` — ich prawa są nieustalone.

## Mapowanie prototyp → kolekcja

| Plik prototypu                                     | Kolekcja      | Klucz naturalny            | Mapowanie pól                                                                                                                                                                          | Uwagi                                                                                              |
| -------------------------------------------------- | ------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| —                                                  | `pilgrimages` | `slug`                     | stałe z `seed.mjs` (`pielgrzymka-demo-2026`, 2026, 15–17.08.2026, published, limit 100)                                                                                                | `collect_pesel = false` (minimalizacja); kontakt fikcyjny `organizator@example.com`                |
| —                                                  | `groups`      | `(pilgrimage, name)`       | 3 grupy na sztywno (prototyp nie ma grup)                                                                                                                                              | Grupy fikcyjne; wydarzenia prototypu nie mają przypisań do grup                                    |
| `catalog.json` (30 pieśni PD + 5 demonstracyjnych) | `songs`       | `(pilgrimage, slug)`       | `slug`, `title`, `category`, `tags`, `lines`, `sort_order`, pełna proweniencja; `is_published` z rejestru                                                                              | 30 `public_domain` opublikowanych decyzją właściciela; 5 demonstracyjnych ma `unknown` i `false`   |
| `catalog.json` (5 modlitw demonstracyjnych)        | `prayers`     | `(pilgrimage, slug)`       | `slug`, `title`, `category`, `subtitle`, `body`, pełna proweniencja; `is_published` z rejestru                                                                                         | wszystkie `unknown` i nieopublikowane                                                              |
| `plan.json`                                        | `plan_days`   | `(pilgrimage, day_number)` | `"Dzień 1: 15 sierpnia"` → `day_number = 1`, `date = 2026-08-15`; `title` = oryginalny tekst, `route` bez zmian                                                                        | data = `start_date` + (numer − 1); miesiące polskie w `seed.mjs`                                   |
| `plan.json` → `events[]`                           | `events`      | `(pilgrimage, slug)`       | `id` → `slug`, `time`/`end` → `starts_at`/`ends_at`, `place` → `place_name`, `desc` → `description`, `tips`, `contact.*` → `contact_name`/`contact_role`/`contact_phone`, `sort_order` | `type` po słowach kluczowych w tytule (msza→mass itd.), awaryjnie `other`; `day` = relacja do dnia |
| `places.json`                                      | `map_points`  | `(pilgrimage, name)`       | `title` → `name`, `desc` → `description`, `lat`/`lng`, `is_published = true`                                                                                                           | `dist` `"2,4 km"` → `distance_km = 2.4` (liczba; przecinek→kropka)                                 |

## Seed pielgrzymek Lourdes / Rzym / Jasna Góra (2026-10)

`npm run pb:seed:pilgrimages` - idempotentny seed z
`apps/api/seed/data/pilgrimages.mjs`:

| Pielgrzymka  | Slug              | Źródło                                                                                                                  |
| ------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Lourdes 2026 | `lourdes-2026`    | [ordynariat.wp.mil.pl](https://ordynariat.wp.mil.pl/duszpasterstwo/pielgrzymka/lourdes-francja/2026/) (program)         |
| Rzym 2025    | `rzym-2025`       | [ordynariat.wp.mil.pl](https://ordynariat.wp.mil.pl/duszpasterstwo/pielgrzymka/jubileuszowa-pielgrzymka-do-rzymu-2025/) |
| Jasna Góra   | `jasna-gora-2026` | **dane syntetyczne** na wzór struktury Lourdes (brak publicznego programu)                                              |

Klucze naturalne: pielgrzymka `slug`, dzień `(pilgrimage, day_number)`,
wydarzenie `(pilgrimage, slug)`, punkt mapy `(pilgrimage, name)`.
Programy są skrócone do kluczowych wydarzeń; pełne tabele pozostają na stronach
źródłowych. **Kontakty są fikcyjne** (`example.com`, `+48 000 000 000`) - seed
nie zawiera danych osobowych organizerów. Dla Rzymu offset czasu to `+01:00`
(luty, CET), dla Lourdes i Jasnej Góry `+02:00` (CEST).

## Jawne pominięcia

- **`chords.json` NIE jest migrowany** — to dane wejściowe biblioteki `svguitar`, zostają w bundlu klienta (E2 F-16).
- **Brak kont użytkowników i zapisów uczestników** — dane osobowe w seedzie są zakazane (ADR-0010); konta powstają przez logowanie OTP (B-07).

## Czas: PL → UTC (krytyczne)

Godziny prototypu (`"06:00"`) to czas lokalny polski. W sierpniu jest CEST (UTC+2),
więc seed buduje znacznik przez `new Date("2026-08-15T06:00:00+02:00").toISOString()`
→ `"2026-08-15T04:00:00.000Z"`. Doklejanie `Z` do godziny przesunęłoby plan o 2 h.
Klient renderuje godziny w strefie `Europe/Warsaw`.
