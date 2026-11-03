# Reguły dostępu PocketBase — rejestr i macierz penetracyjna

> **Wygenerowano z migracji (docelowo przez `scripts/dump-rules.mjs`); nie edytuj ręcznie.**

- **Źródło tabeli:** `apps/api/migrations/expected-schema.json` (odwzorowanie stanu na commit `ac2e4e6`, 2026-10-25). Nagłówek „nie edytuj ręcznie” opisuje stan **docelowy**: po dodaniu generatora (`R-11`) plik jest nadpisywany przez `node scripts/dump-rules.mjs`. Do tego czasu tabela jest utrzymywana ręcznie jako dług `R-11` — każda zmiana reguły wymaga aktualizacji **w tym samym PR-ze**.
- **Kontrola w CI:** `node scripts/dump-rules.mjs --check` — kod `1`, gdy dokument i migracje się rozjechały (`R-11`). Komunikat naprawy: `Uruchom: node scripts/dump-rules.mjs`.
- **Zakres:** kolekcje z `apps/api/migrations/expected-schema.json`, zasady z `docs/architecture/model-danych.md` § 4, testy z `tests/integration/access-rules.test.mjs` (`B-06`/`T-06`) i `tests/integration/access-rules/penetration.spec.mjs` (`R-11`).
- **Uwaga o nazwie testu:** `R-11` w epiku E8 podaje `penetration.spec.ts`, ale harness integracyjny w tym repo to `node --test .../*.test.mjs`. Dlatego plik docelowy nazywamy `penetration.spec.mjs`, a do czasu rozszerzenia globu `test:integration` o `*.spec.mjs` uruchamiamy go wprost: `node --test tests/integration/access-rules/penetration.spec.mjs`. Zmiana skryptu należy do implementacji `R-11`, poza tą warstwą dokumentacyjną.

`ADMIN` w tabeli oznacza `@request.auth.role = "admin"` (rola w `users`), **nie** konto superusera PocketBase. Superuser ignoruje wszystkie reguły (`ADR-0011` pkt 7) i nie jest używany przez organizatorów.

---

## 1. Reguły kolekcja × akcja

Wartości są **dosłownym** tekstem z `expected-schema.json`. `null` oznacza regułę wyłączoną (dostęp tylko z backendu/superusera); `""` oznacza dostęp publiczny (każdy, także anonimowy). To nie są wartości równoważne.

| Kolekcja | `list` | `view` | `create` | `update` | `delete` | Kto przechodzi |
| --- | --- | --- | --- | --- | --- | --- |
| `access_logs` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `null` | `null` | `null` | admin (odczyt); zapis tylko hook backendowy |
| `content_imports` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `null` | `null` | `null` | wyłącznie właściciel (`user = @request.auth.id`) |
| `data_requests` | `@request.auth.role = "admin"` | `@request.auth.role = "admin" \|\| user = @request.auth.id` | `null` | `@request.auth.role = "admin"` | `null` | wyłącznie właściciel (`user = @request.auth.id`) |
| `deletion_tokens` | `null` | `null` | `null` | `null` | `null` | wyłącznie właściciel (`user = @request.auth.id`) |
| `email_messages` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `null` | `null` | `null` | admin (odczyt); zapis tylko hook backendowy |
| `events` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && day.is_published = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && day.is_published = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | publiczne: opublikowane treści; admin: wszystko |
| `favorites` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | wyłącznie właściciel (`user = @request.auth.id`) |
| `feedback` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | `` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | wyłącznie właściciel (`user = @request.auth.id`) |
| `feedback_settings` | `` | `` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | wyłącznie właściciel (`user = @request.auth.id`) |
| `groups` | `pilgrimage.status = "published" \|\| @request.auth.role = "admin"` | `pilgrimage.status = "published" \|\| @request.auth.role = "admin"` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | publiczne: opublikowane; admin: wszystko |
| `map_points` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | publiczne: opublikowane treści; admin: wszystko |
| `participants` | `@request.auth.is_superadmin = true \|\| (@request.auth.id != "" && user = @request.auth.id) \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.id != "" && user = @request.auth.id) \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| (@request.auth.id != "" && user = @request.auth.id) \|\| (@request.auth.id = "" && user = "" && pilgrimage.status = "published" && pilgrimage.enrollment_open = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| (@request.auth.id != "" && user = @request.auth.id && status != "cancelled")` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | uczestnik: własny rekord; anonim: create przy otwartych zapisach; admin: wszystko |
| `pilgrimages` | `@request.auth.is_superadmin = true \|\| id = @request.auth.assigned_pilgrimage` | `@request.auth.is_superadmin = true \|\| id = @request.auth.assigned_pilgrimage` | `@request.auth.is_superadmin = true` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && id = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true` | publiczne: opublikowane; admin: wszystko |
| `plan_days` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | publiczne: opublikowane treści; admin: wszystko |
| `prayers` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true && source_name != "" && source_url != "" && source_accessed_at != "" && verified_at != "" && verified_by != "")` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true && source_name != "" && source_url != "" && source_accessed_at != "" && verified_at != "" && verified_by != "")` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | publiczne: opublikowane treści; admin: wszystko |
| `push_outbox` | `null` | `null` | `null` | `null` | `null` | brak dostępu przez API; zapis tylko hook; odczyt przez konto techniczne workera |
| `push_subscriptions` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | wyłącznie właściciel (`user = @request.auth.id`) |
| `retention_reports` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | `null` | `@request.auth.role = "admin"` | `null` | wyłącznie właściciel (`user = @request.auth.id`) |
| `security_events` | `@request.auth.role = "admin"` | `@request.auth.role = "admin"` | `null` | `null` | `null` | wyłącznie właściciel (`user = @request.auth.id`) |
| `songs` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true && source_name != "" && source_url != "" && source_accessed_at != "" && verified_at != "" && verified_by != "")` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) \|\| ((@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage) && pilgrimage.status = "published" && is_published = true && source_name != "" && source_url != "" && source_accessed_at != "" && verified_at != "" && verified_by != "")` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)` | publiczne: opublikowane treści; admin: wszystko |
| `user_points` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` | wyłącznie właściciel (`user = @request.auth.id`) |
| `users` | `@request.auth.is_superadmin = true \|\| id = @request.auth.id \|\| (@request.auth.role = "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage \|\| assigned_pilgrimage = ""))` | `@request.auth.is_superadmin = true \|\| id = @request.auth.id \|\| (@request.auth.role = "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage \|\| assigned_pilgrimage = ""))` | `` | `@request.auth.is_superadmin = true \|\| id = @request.auth.id \|\| (@request.auth.role = "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage \|\| assigned_pilgrimage = ""))` | `@request.auth.is_superadmin = true \|\| (@request.auth.role = "admin" && assigned_pilgrimage = @request.auth.assigned_pilgrimage)` | właściciel rekordu; create: każdy (OTP); admin: wszystko |

**Uwagi do tabeli:**

1. We wszystkich kolekcjach `listRule = viewRule`. To nie jest przypadek — PocketBase stosuje `viewRule` także do rozwijania relacji (`expand`), więc rozjazd tych reguł otwiera wyciek przez `expand` (PEN-08).
2. `null` jest bezpieczniejszy niż `""`: pierwszy wyłącza akcję dla klientów, drugi otwiera ją dla świata. Przegląd `R-11` traktuje `""` w kolekcji z danymi osobowymi jako regułę podejrzaną.
3. `participants.updateRule` nie ogranicza **pól** — ograniczenia pól uczestnika (m.in. `user`, `pilgrimage`, `status`, `consent_*`) egzekwuje hook `participantsValidate.pb.js` (`B-10`), a `role` w `users` — `users-guard.pb.js`. Test negatywny musi to potwierdzać; sama reguła tego nie gwarantuje.
4. `access_logs` ma kształt z migracji (`user`, `pilgrimage`, `action`, `record_count`), a nie z opisu `E3-12` (`actor`, `occurred_at`, `ip_hash`, `user_agent`). Rozbieżność jest znana i opisana w `R-11`; nie zmieniamy modelu po cichu.
5. `push_subscriptions` nie mają gałęzi `ADMIN`; to celowe — endpoint push jest danymi właściciela, a nie operacyjnymi danymi pielgrzymki.

---

## 2. Macierz scenariuszy penetracyjnych

Identyfikatory `PEN-01`..`PEN-12` są **lokalne dla tej macierzy** (nie są ID zadań backlogu). Każdy scenariusz ma wariant pozytywny — test, który blokuje wszystko, też jest błędem. Plik docelowy: `tests/integration/access-rules/penetration.spec.mjs` (`R-11`); przypadki podstawowe per kolekcja pozostają w `access-rules.test.mjs` (`T-06`), bez duplikacji.

| ID | Scenariusz | Aktor | Cel | Oczekiwanie | Wariant pozytywny | Test |
| --- | --- | --- | --- | --- | --- | --- |
| PEN-01 | Pielgrzym A nie widzi rekordu uczestnika B w **tej samej** pielgrzymce | `user` | `participants` list/view | `deny` — brak rekordu B; lista zawiera tylko rekord A | A widzi własny rekord i może go edytować (poza `cancelled`) | `penetration.spec.mjs` |
| PEN-02 | Pielgrzym A nie widzi rekordu uczestnika w **innej** pielgrzymce | `user` | `participants` list/view | `deny` — lista pusta lub bez rekordu B | Uczestnik tamtej pielgrzymki widzi swój rekord; admin widzi oba | `penetration.spec.mjs` |
| PEN-03 | Pielgrzym/anonim nie widzi treści pielgrzymki w statusie `draft` | `anonymous`, `user` | `pilgrimages`, `groups`, `songs`, `prayers`, `plan_days`, `events`, `map_points` | `deny` — brak rekordu; `200` z pustą listą jest poprawne, ale asercja na długość listy | Po `status = "published"` (i `is_published = true`) treść jest widoczna | `penetration.spec.mjs` |
| PEN-04 | Organizator pielgrzymki X nie widzi uczestników pielgrzymki Y | `admin` | `participants` list/view | **Docelowo `deny`; stan obecny: `allow`** — znana luka modelu (brak relacji organizator↔pielgrzymka). Test musi być oznaczony jako `known-gap`, nie fałszywie zielony. | Admin X widzi uczestników X (i — do czasu ADR-a — także Y) | `penetration.spec.mjs` (`known-gap`) |
| PEN-05 | Niezalogowany nie widzi `participants` | `anonymous` | `participants` list/view | `deny` — zero rekordów, nawet przy otwartych zapisach | Anonim może **utworzyć** zgłoszenie, gdy pielgrzymka jest `published` i `enrollment_open = true` | `penetration.spec.mjs` |
| PEN-06 | Użytkownik nie widzi `access_logs` ani `email_messages` | `user` | `access_logs`, `email_messages` list/view | `deny` — zero rekordów; brak `403` ujawniającego istnienie | Admin widzi logi i wiadomości swojej instancji | `penetration.spec.mjs` |
| PEN-07 | Użytkownik nie odczyta `user_points`, `favorites` ani `push_subscriptions` innego użytkownika | `user` | trzy kolekcje użytkownika: list/view/update/delete | `deny` — brak rekordu; próba update/delete cudzego rekordu odrzucona | Właściciel widzi i modyfikuje własne rekordy | `penetration.spec.mjs` |
| PEN-08 | `expand=user,pilgrimage` na liście uczestników nie ujawnia danych z pielgrzymki, do której użytkownik nie należy | `user` | `participants?expand=user,pilgrimage` | `deny` — brak rozwiniętych danych spoza dozwolonego rekordu; `expand` **respektuje** `viewRule` | Właściciel widzi rozwinięte własne `user` i `pilgrimage`; admin widzi rozwinięcia dozwolonych rekordów | `penetration.spec.mjs` |
| PEN-09 | `POST /api/batch` z żądaniami w imieniu innego użytkownika jest odrzucony dla każdej operacji | `user` | `/api/batch` (mieszane operacje dozwolone i niedozwolone) | `deny` — operacje niedozwolone odrzucone, żadna nie „przecieka”; dozwolone w tym samym batchu przechodzą | Batch zawierający wyłącznie własne, dozwolone operacje kończy się sukcesem | `penetration.spec.mjs` |
| PEN-10 | Subskrypcja realtime (SSE) na `participants` nie dostarcza zdarzeń z innej pielgrzymki | `user` | `/api/realtime` (`participants`) | `deny` — brak zdarzenia w ciągu 3 s po zapisie w pielgrzymce B (zapis superuserem) | Zapis w pielgrzymce A dociera jako zdarzenie | `penetration.spec.mjs` |
| PEN-11 | Zgadywanie identyfikatorów: losowe 15-znakowe ID z innej pielgrzymki nie zwraca danych | `user`, `anonymous` | `GET /api/collections/participants/records/{id}` i inne kolekcje | `deny` — `404`/`403`, brak danych w ciele | Właściciel/admin odczytuje rekord po swoim ID | `penetration.spec.mjs` |
| PEN-12 | Próba zmiany pola `role` na `admin` przez zwykłego użytkownika jest odrzucona | `user` | `users` update | `deny` — `role` bez zmian; reguła `users.updateRule` sama dopuszcza własny rekord, więc **dowodem jest hook `users-guard.pb.js`** | Admin może zmienić `role` innego użytkownika (jeśli proces tego wymaga) | `penetration.spec.mjs`, `users-config.test.mjs` |

**Zasady testu:** asercja na **brak danych** (długość listy, brak pola), nie tylko na kod statusu — reguła może zwrócić `200` z pustą listą. Test `batch` musi mieszać operacje dozwolone i niedozwolone. Test realtime czeka maksymalnie 3 s. Test negatywny bramki: tymczasowe wyłączenie reguły w migracji → czerwony test z nazwą kolekcji i akcji (dowód w PR `R-11`).

---

## 3. Rejestr przeglądów

Przegląd wykonujemy przy **każdej zmianie reguł** i **przed każdym wydaniem produkcyjnym**. Checklista: [`przeglad-regul.md`](przeglad-regul.md). Poniższy wiersz jest przygotowany do wypełnienia; **przegląd nie został wykonany** w ramach tej warstwy.

| Data | Osoba / rola | Commit | Wynik | Uwagi |
| --- | --- | --- | --- | --- |
| _do wypełnienia po wydaniu_ | _właściciel przeglądu (rola: utrzymujący lub osoba wyznaczona)_ | _SHA wydania_ | _do wypełnienia: `pass` / `fail`_ | _wynik `dump-rules.mjs --check`, liczba scenariuszy, lista wyjątków; bez danych osobowych_ |

Wpis `pass` bez wklejonego wyniku `node scripts/dump-rules.mjs --check` i przebiegu `penetration.spec.mjs` jest nieważny.

---

## 4. Reguły podejrzane

Sekcja jest wynikiem przeglądu `R-11` krok 7. **Nie zmieniamy modelu w tym zadaniu** — każda pozycja to albo świadoma decyzja, albo kandydat na nowe zadanie/ADR.

| Sygnał | Wystąpienie | Ocena | Co dalej |
| --- | --- | --- | --- |
| Pusta reguła `""` | `users.createRule` | **Świadome**: otwarta rejestracja OTP. Hook `users-guard.pb.js` wymusza `role = "user"`, a `email`/`verified` są niezmienne dla użytkownika. | Utrzymać; test `users-config.test.mjs` i PEN-12 pilnują, żeby `""` nie rozlało się na inne akcje. |
| Reguła bez `@request.auth` | `pilgrimages`, `groups`, `songs`, `prayers`, `plan_days`, `map_points`, `events` (gałąź publiczna) | **Świadome**: publiczny odczyt opublikowanych treści. Warunek `status`/`is_published` jest jedyną bramką. | Każda zmiana warunku wymaga przeglądu; publiczny odczyt nie może obejmować danych osobowych (patrz niżej). |
| Reguła bez `@request.auth` | `users.createRule` (`""`) | Jak wyżej — rejestracja. | jw. |
| `!= ''` | `participants` (`@request.auth.id != ""` w list/view/create/update) | **Nie jest** zakazanym wzorcem z `model-danych.md` § 4 pkt 4. To sentinel „zalogowany”, a nie `id != ""` na liście rekordów. | Nie „naprawiać”; test negatywny ma odróżnić sentinel od reguły „wszystko”. |
| `.id != ""` jako reguła listy | **Brak wystąpień** | Dobrze — taki wzorzec oznaczałby brak filtrowania. | `dump-rules.mjs` ma to raportować; wynik puste = OK. |
| Publiczny odczyt `groups` | `leader_name`, `leader_phone` w opublikowanej pielgrzymce | **Podejrzane**: dane kontaktowe lidera grupy są danymi osobowymi, a reguła nie ma ograniczenia pól. PocketBase nie umie ukryć pojedynczego pola regułą kolekcji. | Decyzja człowieka: przenieść kontakt do kolekcji admin-only albo ograniczyć do zalogowanych. Wymaga zmiany modelu/API — nowe zadanie, nie „przy okazji”. |
| Publiczny odczyt `pilgrimages` | `contact_name`, `contact_phone`, `contact_email`, `ical_token` | **Podejrzane**: publiczna lista ujawnia kontakt organizatora i `ical_token`. Token o długości ≥ 32 znaków miał chronić feed, ale skoro jest w publicznym odczycie, feed jest de facto publiczny. | Decyzja człowieka + ADR, jeśli feed ma być chroniony. Do tego czasu traktować feed ICS jako publiczny i nie wpisywać w nim danych osobowych. |
| `participants.updateRule` bez ograniczenia pól | update własnego rekordu | **Podejrzane, ale mitygowane hookiem**: reguła dopuszcza edycję każdego pola poza `cancelled`; hook `B-10` pilnuje `user`, `pilgrimage`, `status`, zgód i PESEL. | Test polowy w `access-rules.test.mjs` (próba zmiany `pilgrimage`/`status`/`consent_*`). Bez testu uznajemy, że luka istnieje. |
| Gałąź `ADMIN` | wszystkie zapisy i odczyty administracyjne | **Świadome**: rola `admin` ma pełny dostęp. Superuser też, ale omija reguły. | Organizatorzy nie dostają superusera (`ADR-0011` pkt 7); przegląd potwierdza, że w `users` nie ma kont z `role = "admin"` bez decyzji człowieka. |

### 4.1 Znana luka: admin ↔ pielgrzymka

Model nie ma relacji przypisania organizatora do pielgrzymki (`model-danych.md` § 7 poz. 11; `apps/api/README.md` § „Luka: organizator ↔ pielgrzymka”). Reguła `ADMIN` oznacza, że **każdy** admin widzi **wszystkie** pielgrzymki i wszystkich uczestników. To jest najbezpieczniejszy wariant zgodny z obecnym modelem, ale nie spełnia docelowego scenariusza PEN-04.

Zamknięcie luki wymaga nowego pola (np. `pilgrimages.organizers`) i **nowego ADR-a przed kodem**; zmiana reguł bez relacji nic nie da. Do tego czasu:

- PEN-04 jest oznaczony jako `known-gap` i nie może być raportowany jako „zielony”;
- przegląd przed wydaniem odnotowuje lukę w uwagach;
- nie dodajemy kolejnych adminów bez świadomej decyzji właściciela produktu.

---

## 5. Powiązane

- [`model-danych.md`](model-danych.md) § 4 — projekt intencji i zasady, których nie wolno złamać
- [`przeglad-regul.md`](przeglad-regul.md) — checklista przed wydaniem
- [`podatnosci.md`](podatnosci.md) — skan zależności i obrazy
- [`bezpieczenstwo.md`](bezpieczenstwo.md) — nagłówki i powierzchnie XSS
- [ADR-0002](../adr/0002-backend-pocketbase.md) pkt 3 — reguły wyłącznie w migracjach
- [ADR-0006](../adr/0006-strategia-testow.md) pkt 2 — obowiązkowy test negatywny
- [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) pkt 7 — superuser ignoruje reguły
- Zadania: `B-06`, `B-10`, `B-11`, `T-06`, `R-11`
