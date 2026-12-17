# ADR-0102: Dostęp grup do danych (dyski, nagrania, czaty, aktualności, plan)

- **Status:** Proponowany
- **Data:** 2026-12-17
- **Zweryfikowano z kodem:** 2026-12-17
- **Decydenci:** agent wdrażający issue #582, do akceptacji właściciela repozytorium w PR
- **Dotyczy:** [issue #582](https://github.com/pasjonatprogramowania/ordynariat-app/issues/582), [ADR-0068](0068-dysk-linki-per-grupa.md), [ADR-0093](0093-flagi-funkcji-per-grupa.md), [ADR-0095](0095-egzekwowanie-flag-funkcji-grupy-w-api.md), [ADR-0041](0041-opiekun-grupy-jako-relacja.md), [ADR-0042](0042-rola-opiekuna-grupy.md), [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0053](0053-opiekun-dopisuje-do-grupy.md), [ADR-0060](0060-szyfrowanie-e2e-czatu.md), `apps/api/migrations/expected-schema.json`, `packages/api-client/src/repositories.ts`

## Kontekst

Organizator dzieli uczestników pielgrzymki na grupy (`participants.group`, relacja pojedyncza) i
decyduje, które funkcje widzi każda grupa ([ADR-0093](0093-flagi-funkcji-per-grupa.md), egzekwowanie
w API: [ADR-0095](0095-egzekwowanie-flag-funkcji-grupy-w-api.md)). Brakuje drugiego wymiaru: **które
dane** w działającej funkcji widzi grupa. Dziś:

- dyski: `drive_links.groups` (multi, puste = wszyscy) działa (ADR-0068) i jest wzorcem;
- nagrania: brak pola grup na `recording_categories`/`recordings`;
- czaty: `chat_rooms.group` to relacja **pojedyncza** — pokój należy do jednej grupy;
- aktualności: brak pola grup na `news` — każdy wpis idzie do całej pielgrzymki;
- plan: brak pola grup na `plan_days`; `events.groups` istnieje, ale jest martwe (żadna reguła
  ani aplikacja pielgrzyma go nie filtruje), a w panelu to pole tekstowe z ID grup po przecinku.

Ograniczenia, które musi spełniać rozwiązanie:

- Scoping po stronie API (reguły kolekcji), nie w UI. Ukrycie w interfejsie nie odbiera danych
  z odpowiedzi API (ADR-0026, ADR-0048, ADR-0068).
- PocketBase 0.40.5: na złączeniach `@collection.*` zwykłe `=`/`!=` działa po wszystkich wierszach
  tabeli, więc warunki grup muszą używać `?=` z aliasem tego samego wiersza `participants`
  (`:p`) — lekcja z ADR-0068.
- Relacja multi (`groups`) musi obsłużyć puste pole jako „cała pielgrzymka”.
- Czat jest szyfrowany E2EE: klucze pokoju są przypisane do członków
  (`apps/api/hooks/lib/chatE2ee.js` `listRoomMemberIds`), a zmiana członkostwa wymaga rotacji.
- Aplikacja działa offline-first: cache nie może trzymać danych, do których grupa straciła dostęp.
- Flagi funkcji (ADR-0093/0095) już wyłączają całe funkcje; nowy mechanizm nie może ich omijać.

## Decyzja

Przyjmujemy jeden wzorzec dla wszystkich danych grupowych: pole **`groups`** (relacja multi do
`groups`, `maxSelect` dowolne), puste = **wszystkie grupy pielgrzymki**, z zawężaniem widoczności
w regułach `list`/`view` danej kolekcji. `participants.group` zostaje relacją pojedynczą (jeden
uczestnik = jedna grupa; poza zakresem).

### 1. Kogo dotyczy

| Kto | Skąd grupa | Efekt |
| --- | --- | --- |
| pielgrzym (`users.role = "user"`) | `participants.group` aktywnego zapisu (`pending`, `confirmed`, `waitlist`) na pielgrzymkę rekordu | widzi rekordy z pustym `groups` albo z co najmniej jedną swoją grupą |
| opiekun (`users.role = "opiekun"`) | `users.guardian_group` | jak wyżej, tylko w kolekcjach, do których opiekun ma już dostęp |
| admin pielgrzymki, superadmin | `users.assigned_pilgrimage` / `is_superadmin` | bez zawężania (jak dziś) |
| anonim, konta techniczne (`push_worker`, `media_worker`), `demo_all_pilgrimages` | — | bez zmian; istniejące reguły decydują |

Uczestnik `cancelled` nie daje dostępu (regresja z ADR-0068). Uczestnik bez grupy widzi tylko
rekordy z pustym `groups`.

### 2. Pola i kolekcje

| Kolekcja | Zmiana | Uzasadnienie |
| --- | --- | --- |
| `recording_categories` | `groups` (multi) | nagranie należy do kategorii i **dziedziczy** jej grupy; `recordings` i pobieranie pliku (`recording_sources`, reguła `view` na `recordings`) sprawdzają `category.groups`. Mniej miejsc do utrzymania niż pole na każdym nagraniu, a chęć ukrycia jednego nagrania = osobna kategoria |
| `chat_rooms` | `group` (single) → `groups` (multi), migracja danych `group` → `groups` | jeden pokój może obsłużyć grupy B i C; `groups` puste = pokój całej pielgrzymki |
| `news` | `groups` (multi) | wpis „cała pielgrzymka” = puste `groups`; push tylko do odbiorców |
| `plan_days` | `groups` (multi) | dzień z grupami widzą tylko te grupy, więc dwie grupy mogą mieć różne dni o tym samym numerze/dacie |
| `events` | istniejące `groups` (multi) ożywione | wydarzenie dziedziczy widoczność dnia i dodatkowo zawęża do swoich grup; puste = wszystkie grupy widocznego dnia |
| `drive_links` | bez zmian | wzorzec już istnieje (ADR-0068) |

Pola `groups` nie dostają `pilgrimage` w nazwie: grupy są już przypisane do pielgrzymki przez
`groups.pilgrimage`, a reguły porównują pielgrzymkę rekordu z pielgrzymką uczestnika.

### 3. Reguły

Wspólny warunek dla uczestnika (alias `:p`):

```
(groups:length = 0 || @collection.participants:p.group ?= groups.id)
&& @collection.participants:p.pilgrimage ?= pilgrimage
&& @collection.participants:p.user ?= @request.auth.id
&& (@collection.participants:p.status ?= "pending" || ... ?= "confirmed" || ... ?= "waitlist")
```

Dla `recording_categories`/`recordings` zamiast `groups.id` jest `category.groups.id`. Dla
opiekuna warunek zawężenia to `(groups:length = 0 || groups.id ?= @request.auth.guardian_group)`
w gałęzi opiekuna, która już istnieje w danej kolekcji. Reguły `create/update/delete` zostają
administracyjne (bez zmian); grupy ustawia organizator w panelu.

Dla `events` dochodzi warunek widoczności dnia: reguła `events` sprawdza `day.is_published` już
dziś; dojdzie do tego to samo zawężenie grupowe dnia (`day.groups:length = 0 || day.groups.id ?= ...`).

### 4. Perspektywa pielgrzyma i cache offline

Aplikacja pielgrzyma pokazuje wyłącznie to, co zwraca API. Cache (PWA/Workbox) trzyma rekordy
przefiltrowane dla grupy; po zmianie grupy uczestnika (albo wylogowaniu) cache tych kolekcji jest
czyszczony, a TTL pozostaje ograniczeniem do odświeżenia. iCal (`pilgrimages.ical_token`) i
asystent (`today_plan`, #554) zwracają plan grupy użytkownika, nie cały plan pielgrzymki.

### 5. Czat E2EE

Członkostwo pokoju to suma członków grup z `groups` (oraz adminów pielgrzymki jak dziś);
`listRoomMemberIds` zwraca unię, a nie członków jednej grupy. Klucze pokoju (`chat_room_keys`) są
wydawane per członek istniejącym mechanizmem; odejście grupy zmniejsza członkostwo i wymaga rotacji
klucza (`rotationNeeded`). Zmiana `groups` pokoju w panelu jest zmianą członkostwa.

### 6. Relacja do `disabled_features`

Flaga funkcji ma pierwszeństwo: wyłączona funkcja nie jest dostępna wcale (ADR-0095), a `groups`
zawęża dane tylko wtedy, gdy funkcja jest włączona. Pole `groups` nie przywraca dostępu do
wyłączonej funkcji i nie jest sprawdzane w panelu admina (admin widzi wszystko).

### 7. Import i eksport

Relacje w plikach CSV są **po nazwie**, nie po ID: grupa w imporcie uczestników, listy grup dni i
wydarzeń planu, kolumna „Grupy” w pozostałych eksportach. Eksport jest jednocześnie wzorem importu
(round-trip). Kolor grupy nadaje aplikacja, nie plik.

## Konsekwencje

### Pozytywne

- Jedno pole `groups` i jeden wzorzec reguł na wszystkich kolekcjach; nowa kolekcja kopiuje wzorzec z ADR-0068.
- Organizator zarządza dostępem w jednym miejscu (ustawienia grupy i formularz pozycji edytują to samo pole).
- Negatywne testy integracyjne reguł (ADR-0068, AGENTS.md § 9 pkt 2) dają dowód, że grupa A nie widzi danych grupy B.

### Negatywne / koszty

- Reguły czatu i nagrań są długie; każda zmiana wymaga testu na PocketBase 0.40.5.
- Migracja `chat_rooms.group` → `groups` dotyka danych czatu i członkostwa E2EE; wymaga kopii i testu migracji (`down` przywraca pojedynczą grupę z pierwszego elementu).
- Zmiana grupy widoczna jest dopiero po odświeżeniu; w offline do TTL cache stary zakres może być widoczny (świadomy koszt offline, jak w ADR-0068).
- Opiekun bez `guardian_group` widzi wyłącznie rekordy z pustym `groups`.

### Neutralne

- `participants.group` pozostaje pojedyncze; uczestnik w kilku grupach to osobna decyzja.
- Status `Proponowany`: kod powstaje przed zatwierdzeniem zgodnie z procedurą `docs/adr/README.md`; zatwierdzenie przed scaleniem PR należy do właściciela.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Filtrowanie po grupach tylko w UI | Rekord grupy B jest w odpowiedzi API; narusza wymóg scopingu po stronie API (ADR-0068). |
| Osobna tabela ACL (`record_groups`) dla każdej kolekcji | Więcej kolekcji i hooków; relacja multi w PocketBase daje to samo. |
| `groups` na pojedynczych nagraniach zamiast kategorii | Więcej pracy dla organizatora, te same możliwości; kategoria jest naturalną jednostką |
| Pokój czatu = jedna grupa (stan obecny) | Nie da się dać jednego pokoju grupom B i C bez duplikowania pokoi i historii. |
| Osobne kopie aktualności per grupa | Duplikacja treści i zdjęć; jedno pole `groups` wystarcza. |
| Reguły porównujące `group` przez `=` bez `?=` | PB 0.40.5 porównuje po wszystkich wierszach `participants`; anulowany uczestnik blokuje dostęp (ADR-0068 pkt 1). |

## Powiązane

- Issues: [#582](https://github.com/pasjonatprogramowania/ordynariat-app/issues/582)
- Dokumentacja: `docs/architecture/model-danych.md`, `docs/architecture/rodo.md`
- ADR: [0026](0026-przydzial-kont-do-pielgrzymki.md), [0041](0041-opiekun-grupy-jako-relacja.md), [0042](0042-rola-opiekuna-grupy.md), [0048](0048-czat-pielgrzymki.md), [0053](0053-opiekun-dopisuje-do-grupy.md), [0060](0060-szyfrowanie-e2e-czatu.md), [0068](0068-dysk-linki-per-grupa.md), [0093](0093-flagi-funkcji-per-grupa.md), [0095](0095-egzekwowanie-flag-funkcji-grupy-w-api.md)
