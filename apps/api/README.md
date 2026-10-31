# Ordynariat App — API (PocketBase 0.40.5)

Backend: PocketBase 0.40.5. Schema definiowana **wyłącznie** plikami migracji
w `apps/api/migrations/`. Kolejność wynika z prefiksu nazwy
(`migrate up` stosuje pliki alfabetycznie).

## Migracje

| Plik                                    | Kolekcje                                                                                | Uwagi                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1751000000_users.js`                   | `users` (wbudowana kolekcja auth)                                                       | Pobiera istniejącą kolekcję przez `app.findCollectionByNameOrId('users')` — **nie** tworzy nowej (czysta baza już ją ma). Ustawia: `passwordAuth.enabled=false`, `otp.enabled=true`, `otp.duration=900`, `otp.length=6`, `authToken.duration=2592000`, `createRule=''`, reszta reguł `null`. Dokłada pola `phone`, `role` (`user`\|`admin`, required), `consent_marketing`, `last_login_at`. |
| `1751000100_domain.js`                  | `pilgrimages`, `groups`, `participants`                                                 | Kolekcja `users` pobierana przez `findCollectionByNameOrId` (nie zmienna `users` z innego pliku).                                                                                                                                                                                                                                                                                            |
| `1751000101_users_active_pilgrimage.js` | pole `users.active_pilgrimage` (relation → `pilgrimages`)                               | Osobna migracja — `pilgrimages` musi już istnieć.                                                                                                                                                                                                                                                                                                                                            |
| `1751000200_content.js`                 | `songs`, `prayers`, `plan_days`, `events`, `map_points`                                 | `chords.json` **nie** trafia do bazy (zostaje w bundlu klienta).                                                                                                                                                                                                                                                                                                                             |
| `1751000300_userdata.js`                | `user_points`, `favorites`, `push_subscriptions`, `access_logs`, `email_messages`       | Kody OTP **nie** są tu zapisywane — trzyma je systemowa kolekcja `_otps`.                                                                                                                                                                                                                                                                                                                    |
| `1751000400_access_rules.js`            | reguły dostępu wszystkich kolekcji                                                      | Jeden plik, komplet reguł z `docs/architecture/model-danych.md` § 4.                                                                                                                                                                                                                                                                                                                         |
| `1751000510_rodo_security.js`           | `retention_reports`, `security_events`, `data_requests`, `deletion_tokens` + limiter IP | Z-15 (R-03/R-04/R-08); akcja `access_logs.action = export_own_data`; `rateLimits` 20/h i 30/h.                                                                                                                                                                                                                                                                                               |
| `1751000600_security_email_hash.js`     | `security_events.email_hash`                                                            | Precyzyjny skrót e-maila do resetu licznika nadużyć bez kolizji masek (R-08).                                                                                                                                                                                                                                                                                                                |
| `1751000700_content_provenance.js`      | pola proweniencji `songs` i `prayers` + bramka publikacji                               | ADR-0018 / #156: 18 pól źródła, licencji i recenzji; istniejące rekordy dostają `license_status = unknown` i `is_published = false`. Rollback usuwa pola i przywraca regułę `is_published`.                                                                                                                                                                                                  |
| `1751001000_push_notifications.js`      | pola zgody `push_subscriptions`, kolekcja `push_outbox`                                 | C-03 ([ADR-0012](../../docs/adr/0012-powiadomienia-push.md)): dokłada `consent_version`/`consent_at` (idempotentnie) i tworzy `push_outbox` z regułami `null`.                                                                                                                                                                                                                               |

## Tabele kolekcji

### Domenowe

| Kolekcja       | Pole                                                                                                                                                                                                                                                                                                                                                                                                                 | Typ | Wymagane                             | Indeks                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `pilgrimages`  | `name` / `slug` (unikalny) / `edition` / `start_date` / `end_date` / `description` (editor) / `hero_image` (file) / `status` (`draft`\|`published`\|`archived`) / `enrollment_open` / `enrollment_opens_at` / `enrollment_closes_at` / `capacity` / `contact_name` / `contact_phone` / `contact_email` / `privacy_policy_url` / `collect_pesel` / `retention_months` / `ical_token` (unikalny, opcjonalny)           | mix | zob. model danych § 3.2              | `idx_pilgrimages_slug` (UNIQUE), `idx_pilgrimages_status`, `idx_pilgrimages_ical_token` (UNIQUE)                      |
| `groups`       | `pilgrimage` (relation, cascade) / `name` / `leader_name` / `leader_phone` / `color` / `capacity` / `sort_order`                                                                                                                                                                                                                                                                                                     | mix | `pilgrimage`, `name`                 | `idx_groups_pilgrimage`                                                                                               |
| `participants` | `pilgrimage` (required) / `user` (opcjonalne) / `group` / `first_name` / `last_name` / `email` / `phone` / `birth_date` / `pesel` (domyślnie puste) / `address` / `shirt_size` / `health_notes` / `emergency_contact_*` / `status` (`pending`\|`confirmed`\|`waitlist`\|`cancelled`) / `notes` / zgody (`consent_processing`, `consent_health`, `consent_image`, `consent_version`, `consent_at`, `consent_ip_hash`) | mix | `pilgrimage`, dane osobowe, `status` | `idx_participants_pilgrimage`, `idx_participants_user`, `idx_participants_status`, `idx_participants_pilgrimage_user` |

### Treści (per pielgrzymka)

| Kolekcja     | Kluczowe pola                                                                                                                                                                                                                                                                                                              | Indeks                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `songs`      | `pilgrimage`, `slug`, `title`, `author`, `category`, `tags` (json), `lines` (json, kształt `[{text, chords}]`), `sort_order`, `is_published`; pola proweniencji z ADR-0018 (`source_*`, `license_*`, `author_text`, `author_music`, `death_dates`, `attribution`, `verified_*`, `verification_note`)                       | `idx_songs_pilgrimage_slug` (UNIQUE)                                            |
| `prayers`    | `pilgrimage`, `slug`, `title`, `category`, `subtitle`, `body` (**editor** — klient renderuje jako tekst, zakaz `v-html`), `is_published`; te same pola proweniencji co `songs` (ADR-0018)                                                                                                                                  | `idx_prayers_pilgrimage_slug` (UNIQUE)                                          |
| `plan_days`  | `pilgrimage`, `date` (realna data ISO), `day_number`, `title`, `route`, `is_published`                                                                                                                                                                                                                                     | `idx_plan_days_pilgrimage_number` (UNIQUE)                                      |
| `events`     | `pilgrimage` (denormalizacja), `day` → `plan_days`, `slug`, `title`, `type` (`departure`\|`mass`\|`meal`\|`rest`\|`prayer`\|`transport`\|`other` — dokładnie 7 wartości), `starts_at`, `ends_at`, `place_name`, `address`, `lat`, `lng`, `description`, `tips` (json), `groups` (multi → `groups`), kontakty, `sort_order` | `idx_events_pilgrimage_slug` (UNIQUE), `idx_events_day`, `idx_events_starts_at` |
| `map_points` | `pilgrimage`, `name`, `description`, `lat`, `lng`, `category`, `distance_km` (**number**), `is_published`                                                                                                                                                                                                                  | `idx_map_points_pilgrimage`                                                     |

Kształt `songs.lines`: `Array<{ text: string, chords: string }>`, gdzie `chords`
to symbole rozdzielone spacją (np. `"D G D"`). Używają go seed (B-12) i klient.

### Użytkownika

| Kolekcja             | Kluczowe pola                                                                                                                             | Indeks                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `user_points`        | `user`, `pilgrimage`, `name`, `lat`, `lng`, `note`                                                                                        | `idx_user_points_user`                                  |
| `favorites`          | `user`, `pilgrimage`, `item_type` (`song`\|`prayer`), `item_id` (bez FK — waliduje aplikacja)                                             | `idx_favorites_unique` (UNIQUE na 4 polach)             |
| `push_subscriptions` | `user`, `pilgrimage` (opcjonalna), `endpoint` (unikalny), `p256dh`, `auth`, `user_agent`, `consent_version`, `consent_at`                 | `idx_push_subscriptions_endpoint` (UNIQUE)              |
| `push_outbox`        | `pilgrimage` (wymagane, cascade), `event` (opcjonalne), `title`, `body`, `url`, `attempts`, `last_error`, `sent_at`                       | `idx_push_outbox_pending`, `idx_push_outbox_pilgrimage` |
| `access_logs`        | `user`, `pilgrimage`, `action` (`list_participants`\|`view_participant`\|`export_participants`\|`delete_data`), `record_count`            | `idx_access_logs_created`, `idx_access_logs_pilgrimage` |
| `email_messages`     | `to`, `template` (`otp`\|`enrollment_confirmation`\|`reminder`), `status` (`queued`\|`sent`\|`failed`), `error`, `attempts`, `pilgrimage` | `idx_email_messages_to_created`                         |

Kody OTP nie są zapisywane w `email_messages`; trzyma je systemowa kolekcja `_otps`.

## Reguły dostępu (B-06) — kolekcja → dokładny string → status

Źródło: `docs/architecture/model-danych.md` § 4. `ADMIN` = `@request.auth.role = "admin"`.

| Kolekcja                                         | listRule                                                                                                | viewRule                | createRule                                                                                                                                                                         | updateRule                                                                                | deleteRule                         | Test           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------- | -------------- |
| `users`                                          | `id = @request.auth.id`                                                                                 | `id = @request.auth.id` | `` (otwarta rejestracja)                                                                                                                                                           | `id = @request.auth.id \|\| ADMIN`                                                        | `id = @request.auth.id \|\| ADMIN` | `access-rules` |
| `pilgrimages`                                    | `status = "published" \|\| ADMIN`                                                                       | jw.                     | `ADMIN`                                                                                                                                                                            | `ADMIN`                                                                                   | `ADMIN`                            | `access-rules` |
| `groups`                                         | `pilgrimage.status = "published" \|\| ADMIN`                                                            | jw.                     | `ADMIN`                                                                                                                                                                            | `ADMIN`                                                                                   | `ADMIN`                            | `access-rules` |
| `participants`                                   | `(@request.auth.id != "" && user = @request.auth.id) \|\| ADMIN`                                        | jw.                     | `(@request.auth.id != "" && user = @request.auth.id) \|\| (@request.auth.id = "" && user = "" && pilgrimage.status = "published" && pilgrimage.enrollment_open = true) \|\| ADMIN` | `(@request.auth.id != "" && user = @request.auth.id && status != "cancelled") \|\| ADMIN` | `ADMIN`                            | `access-rules` |
| `songs`, `prayers`                               | `(pilgrimage.status = "published" && is_published = true && <bramka proweniencji ADR-0018>) \|\| ADMIN` | jw.                     | `ADMIN`                                                                                                                                                                            | `ADMIN`                                                                                   | `ADMIN`                            | `access-rules` |
| `plan_days`, `map_points`                        | `(pilgrimage.status = "published" && is_published = true) \|\| ADMIN`                                   | jw.                     | `ADMIN`                                                                                                                                                                            | `ADMIN`                                                                                   | `ADMIN`                            | `access-rules` |
| `events`                                         | `(pilgrimage.status = "published" && day.is_published = true) \|\| ADMIN`                               | jw.                     | `ADMIN`                                                                                                                                                                            | `ADMIN`                                                                                   | `ADMIN`                            | `access-rules` |
| `user_points`, `favorites`, `push_subscriptions` | `user = @request.auth.id`                                                                               | jw.                     | `user = @request.auth.id`                                                                                                                                                          | `user = @request.auth.id`                                                                 | `user = @request.auth.id`          | `access-rules` |
| `access_logs`                                    | `ADMIN`                                                                                                 | `ADMIN`                 | `null` (tylko hook)                                                                                                                                                                | `null`                                                                                    | `null`                             | `access-rules` |
| `email_messages`                                 | `ADMIN`                                                                                                 | `ADMIN`                 | `null` (tylko hook)                                                                                                                                                                | `ADMIN`                                                                                   | `ADMIN`                            | `access-rules` |
| `push_outbox`                                    | `null` (brak dostępu dla user; odczyt przez konto techniczne workera)                                   | `null`                  | `null` (tylko hook)                                                                                                                                                                | `null`                                                                                    | `null`                             | `access-rules` |

## Luka: organizator ↔ pielgrzymka

Model danych nie ma relacji przypisania organizatora do pielgrzymki
(luka nr 12 w `docs/backlog/README.md` § 2.4; model danych § 7 poz. 11:
„Świadoma luka: dopóki nie ma relacji, każdy `admin` widzi wszystko").

Wybrana reguła: rola `admin` ma dostęp do **wszystkich** pielgrzymek
(`ADMIN` w każdej regule powyżej). To najbezpieczniejsza reguła zgodna
z tabelą modelu („admin: wszystko") — nie wymyślamy nowej relacji ani pola.
Zamknięcie luki wymaga nowego ADR-a (np. pole `pilgrimages.organizers`).

## Długość `pilgrimages.ical_token`

Pole ma `min: 32` w definicji `TextField` — długość egzekwuje **sama baza**
(PocketBase `TextField.min`): pusta wartość przechodzi (pole opcjonalne),
każda niepusta musi mieć ≥ 32 znaki. Test negatywny w
`tests/integration/domain-collections.test.mjs`.

## Bramka migracji (B-13)

`node scripts/check-migrations.mjs` — uruchamia migracje na **czystym**
katalogu danych w temp OS (nigdy w repo), pobiera schemat przez API
z tokenem superusera i porównuje z
`apps/api/migrations/expected-schema.json` (liczba kolekcji, nazwy pól,
indeksy, reguły). Kod wyjścia `1` przy niezgodności.
`--update` regeneruje plik po ręcznym sprawdzeniu diffa.

## Pola bool: `required: false` (ustalenie platformowe)

Epik E1 oznacza boole (`enrollment_open`, `collect_pesel`, `consent_marketing`,
`is_published`) jako wymagane. PocketBase traktuje `required: true` w `BoolField`
dosłownie: wartość `false` jest odrzucana jako „cannot be blank" — nie dałoby się
zamknąć zapisów ani odmówić zgody marketingowej. Dlatego wszystkie `BoolField`
mają `required: false` (kolumna zawsze istnieje, serializuje się jako true/false),
a wartości domyślne (`false`) nadają hooki z B-07. „Wymagalność" z epiku jest
spełniona przez obecność kolumny, nie przez flagę bazy.

## Hooki (B-07–B-11)

| Plik                                    | Zdarzenie                                                                                                   | Co robi                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hooks/onRecordRequestOTPRequest.pb.js` | `onRecordRequestOTPRequest` + `routerAdd` + `onMailerRecordOTPSend`                                         | rejestracja konta przy pierwszym kodzie (B-07); limity 60 s / 5 h per e-mail, licznik `email_messages` (B-08); mailbox testowy `GET /api/ordynariat/test/last-otp` (tylko `APP_ENV` = development/local/test; poza allowlistą route nie istnieje); zapamiętanie kodu z wysyłki + status wiersza `sent`/`failed` (B-09); lazy-init szablonu OTP i SMTP z env przy pierwszym żądaniu |
| `hooks/participantsValidate.pb.js`      | `onRecordCreateRequest` + `onRecordUpdateRequest`                                                           | reguły 1–7 zapisu uczestnika + pola serwerowe (`consent_at`, `consent_ip_hash` = SHA-256(IP + sól), `consent_version`) (B-10)                                                                                                                                                                                                                                                      |
| `hooks/users-guard.pb.js`               | `onRecordCreateRequest` + `onRecordUpdateRequest`                                                           | create: wymuszenie `role = user` dla zwykłych (B-06 nie blokuje); update: `role`/`email`/`verified` niezmienne dla użytkownika (B-10)                                                                                                                                                                                                                                              |
| `hooks/accessLog.pb.js`                 | `onRecordsListRequest` + `onRecordViewRequest` + `onRecordDeleteRequest` + `GET /api/ordynariat/log-export` | wpisy `list_participants` / `view_participant` (tylko cudze) / `delete_data` / `export_participants` — wyłącznie dla roli `admin` (B-11)                                                                                                                                                                                                                                           |
| `hooks/pushNotifications.pb.js`         | `onRecordAfterCreateSuccess` + `onRecordAfterUpdateSuccess` na `events`                                     | kolejka `push_outbox`: przy nowym wydarzeniu lub zmianie `starts_at`/`ends_at`/`place_name`/`address`/`title` w pielgrzymce `published` dopisuje wiersz (`Zmiana planu`, treść sanitowana z e-maili i telefonów); wyjątek nie blokuje zapisu (C-03)                                                                                                                                |
| `hooks/templates/otp-pl.txt`            | —                                                                                                           | treść e-maila z kodem po polsku, `{OTP}` + `{OTP_ID}`, zero linków (B-09)                                                                                                                                                                                                                                                                                                          |

Reguły 1–7 (B-10): 1: `user` = zalogowany · 2: `consent_processing` wymagana ·
3: `health_notes` wymaga `consent_health` (art. 9 RODO) · 4: PESEL tylko gdy
`collect_pesel` · 5: okno zapisów (status + `enrollment_open` + granice dat;
admin poza oknem) · 6: brak drugiego nieanulowanego zapisu · 7: pełny limit →
`status = "waitlist"` (sukces, nie błąd). Komunikaty po polsku (kontrakt dla UI).

## Ustalenia platformowe JSVM 0.40.5 (empiryczne)

- Deklaracje z góry pliku `.pb.js` **nie są widoczne** w callbackach hooków
  (`normEmail is not defined`); domknięcia utworzone w jednym wykonaniu
  nie działają po jego zakończeniu (np. parametr fabryki handlera).
  Wszystko definiujemy wewnątrz callbacków.
- `onBootstrap` + zapytanie o kolekcję = panic goja (DAO niegotowe).
  Globalne `onServe` nie istnieje; `$app.onServe` istnieje, ale callback się
  nie odpala. Ustawienia robimy lazy przy pierwszym żądaniu (idempotentnie).
- `e.requestInfo()` wołać RAZ (body może być strumieniem jednokrotnego odczytu);
  wartości body wymusić na string (`String(...)`) — opakowania Go nie mają metod JS.
- `new ApiError(429, msg)` działa; `ForbiddenError(msg)` rzuca TypeError (403 przez ApiError).
- `onRecordRequestOTPRequest`: `e.record = record` nie podmienia rekordu dla handlera.
- Porównania dat w filtrach: format PB to `YYYY-MM-DD HH:mm:ss.sssZ` (spacja, nie `T`).
- `$os.readFile` zwraca tablicę bajtów — dekodujemy ręcznie do UTF-8.
- `users.otp.emailTemplate` to OBIEKT `{subject, body}`, nie string.
- Mailer wysyła asynchronicznie — test odczytuje kod z mailboxa w pętli do 10 s.
- `onMailerRecordOTPSend` odpala się PRZED transportem: status wiersza ustalamy
  po `e.next()` na podstawie `_otps.sentTo` (`sent` / `failed` + zredagowany `error`).
- `created` w `email_messages` to data bez `T` — testy porównują przez `Date.parse().
