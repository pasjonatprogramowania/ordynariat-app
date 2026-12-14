# ADR-0068: Dysk - linki do zasobów zewnętrznych per grupa i jedno kopiowanie w aplikacji

- **Status:** Zatwierdzony
- **Data:** 2026-12-05
- **Decydenci:** właściciel repozytorium (do zatwierdzenia), agent wdrażający issue #360
- **Dotyczy:** [issue #360](https://github.com/pasjonatprogramowania/ordynariat-app/issues/360), `apps/api/migrations/1751008600_drive_links.js`, `packages/ui/src/composables/useClipboard.ts`, ADR-0028, ADR-0041, ADR-0044, ADR-0048, ADR-0026

## Kontekst

Organizatorzy trzymają materiały pielgrzymki na dyskach zewnętrznych (Google Drive, OneDrive,
SharePoint): zdjęcia, nuty, listy, skany. Dziś linki krążą w wiadomościach i giną. Potrzebna
jest uporządkowana lista z opisem, którą organizator prowadzi w panelu i przypisuje do grup
pielgrzymów. Pielgrzym otwiera link albo kopiuje go do schowka.

Ograniczenia:

- Scoping musi być po stronie API (reguły kolekcji), nie w UI. Ukryty w UI link nadal leży w odpowiedzi API.
- Pielgrzym nie widzi linków cudzej grupy nawet przy bezpośrednim wywołaniu API z filtrem (ADR-0026, ADR-0048).
- Wzorzec pielgrzym-uczestnik-grupa już istnieje w regułach czatu: `@collection.participants…?=` (migracja `1751006000_chat_collections.js`). Relacja multi wymaga aliasu, żeby warunki dotyczyły tego samego wiersza uczestnika. Reguła musi mieć test integracyjny na PocketBase 0.40.5 (ADR-0002).
- Kopiowanie w repo jest zduplikowane: dwie kopie helpera `copyText` (`apps/web/src/utils/clipboard.ts`, `packages/ui/src/utils/clipboard.ts`) i sześć miejsc, które same wołają `Notify` z różnym tekstem. Część nie mówi nic przy błędzie, co dla osób nietechnicznych oznacza „nic się nie stało”.
- Aplikacja działa w przeglądarce i w Cordovie. Zewnętrzne linki w Cordovie mają iść przez istniejący mechanizm `_system` (`apps/web/src/pwa`), a zmiany Cordovy są tylko na `feat/android-cordova` (AGENTS.md §4.3).

## Decyzja

Przyjmujemy kolekcję `drive_links` z relacją `pilgrimage` (wymagana), `description` (tekst, wymagany, maks. 300 znaków), `url` (tekst, wymagany, maks. 2000 znaków, wzorzec `(?i)^https?://\S+$`), `groups` (relacja multi do `groups`, puste = wszyscy w pielgrzymce) i `sort_order` (liczba), oraz reguły:

| Operacja | Kto | Warunek |
| --- | --- | --- |
| list / view | superadmin | bez ograniczeń |
| list / view | admin | `pilgrimage = @request.auth.assigned_pilgrimage` |
| list / view | opiekun | pielgrzymka przypisana i (`groups:length = 0` albo `groups ?= @request.auth.guardian_group`) |
| list / view | pielgrzym (`user`) | pielgrzymka przypisana i (`groups:length = 0` albo aktywny uczestnik grupy z linku: `@collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.group ?= groups.id && @collection.participants:p.user ?= @request.auth.id && (@collection.participants:p.status ?= "pending" \|\| … ?= "confirmed" \|\| … ?= "waitlist")`) |
| create / update / delete | superadmin, admin pielgrzymki | jak wyżej dla `pilgrimage` |
| wszyscy pozostali, anonim | - | brak dostępu |

Uzasadnienie elementów:

1. **Operatory `?=` na złączeniu `participants`.** PocketBase 0.40.5 kompiluje zwykłe `=` i `!=` na polach złączenia `@collection` do `NOT EXISTS` po wszystkich wierszach tabeli `participants`, a nie tylko po wierszach tego linku. Jeden anulowany wpis (`status != "cancelled"`) albo uczestnik innej pielgrzymki (`pilgrimage = pilgrimage`) blokował wtedy dostęp wszystkim pielgrzymom. Sprawdzone zapytaniem SQL z trybu dev (`LEFT JOIN participants … WHERE … NOT EXISTS`) i testem regresji w `tests/integration/drive-links.test.mjs` (anulowany uczestnik w grupie A, aktywny uczestnik w P2). `?=` daje dopasowanie wiersza bez podzapytania. Status „aktywny” to lista pozytywna, bo `cancelled` jest jedynym wykluczonym statusem.
   Wszystkie trzy warunki (`pilgrimage`, `group`, `user`) i `status` muszą pochodzić z tego samego wiersza `participants`. Przy warunkach `?=` rzeczywiście tak jest, bo każdy warunek zawęża ten sam wiersz złączenia.
2. **`url` jako tekst z wzorcem, nie typ `url`.** Walidator PocketBase `URLField` sprawdza poprawność adresu, ale nie ogranicza schematu; wzorzec odrzuca `javascript:`, `data:` i `ftp:`. Tekst z `pattern` jest wymuszany przez API, więc UI nie jest jedyną barierą.
3. **Otwieranie linku** to zwykły `href` z `target="_blank"` i `rel="noopener noreferrer"` w przeglądarce. W Cordovie zewnętrzny link idzie przez istniejący mechanizm `_system` z `apps/web/src/pwa`. Ten ADR nie zmienia kodu Cordovy.
4. **Jeden helper kopiowania** `useClipboard()` w `packages/ui` (używany przez web i admin). Zwraca wynik, a `Notify` ustawia jawnie `position: 'top'`. Sukces pokazuje `common.copied` albo podany tekst, błąd `common.copyFailed` („Nie udało się skopiować. Zaznacz i skopiuj ręcznie.”). Zostaje jedna implementacja `copyText` z fallbackiem `readonly`, która nie raportuje sukcesu, gdy kopiowanie się nie udało.
5. **Brak zmian w `ADR-0028`.** Kolekcja `pilgrimage_documents` (dokumenty PDF i linki) zostaje bez zmian; `drive_links` to osobna, grupowa kolekcja.

## Konsekwencje

### Pozytywne
- Pielgrzym dostaje z API tylko to, co mu wolno, także przy zapytaniach z filtrem. Negatywne testy integracyjne to potwierdzają.
- Jedna implementacja kopiowania i jeden komunikat o błędzie w całej aplikacji.
- Reguła uczestnika z aliasem `:p` jest wzorcem dla kolejnych kolekcji per grupa.

### Negatywne / koszty
- Reguły z relacją multi są dłuższe i trudniejsze do czytania. Każda zmiana wymaga testu integracyjnego na PocketBase 0.40.5.
- Pole `url` jako tekst nie daje walidacji formatu, którą oferuje typ `url`. Dokładnie tyle samo sprawdza wzorzec; szczegółową walidację DNS i dostępności linku pominięto.
- **Cache linków a grupy.** Web scopuje cache `drive_links` dodatkowo po id użytkownika i czyści go przy wylogowaniu/zmianie pielgrzymki. Zmiana przynależności do grupy w trybie offline pozostaje widoczna do najbliższego odświeżenia (TTL 10 min) — to świadomy koszt offline.
- Admin pielgrzymki P1 może przez bezpośrednie wywołanie API przypisać grupę z P2. Link nadal należy do P1 i nie jest widoczny dla pielgrzymów P2, ale to wada integralności danych. Naprawa wymaga reguły porównującej `groups.pilgrimage` z `pilgrimage` (zapisać w kolejnym ADR, gdy będzie potrzebna).

### Neutralne
- Kolekcja korzysta z tego samego scope co `pilgrimage_documents` (ADR-0026, migracja `1751002000`).
- Status ADR `Proponowany` oznacza, że kod powstaje przed zatwierdzeniem zgodnie z procedurą w `docs/adr/README.md`. Zatwierdzenie przed scaleniem PR jest wymagane.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Filtrowanie linków tylko w UI (`groups` po stronie klienta) | Link grupy B jest w odpowiedzi API; bezpośrednie wywołanie go zwraca. Narusza wymóg scopingu po stronie API. |
| Osobna kolekcja `drive_link_groups` (tabela łącząca) | Dodatkowa kolekcja bez potrzeby. Relacja multi w PocketBase daje to samo przy mniejszym koszcie. |
| Typ pola `url` z hookiem walidującym schemat | Więcej kodu i kolejny plik hooka tylko do schematu. Wzorzec tekstowy wystarcza i jest testowany. |
| Biblioteka do kopiowania (npm) | Jedna funkcja, którą da się napisać bez zależności (AGENTS.md §7). |

## Powiązane

- Issues: #360
- Dokumentacja: `docs/architecture/model-danych.md`, `docs/architecture/rodo.md` (kolekcja nie przechowuje danych osobowych; zapisy to linki organizatora)
- ADR: [0002](0002-backend-pocketbase.md), [0015](0015-quasar-zamiast-vuetify.md), [0026](0026-przydzial-kont-do-pielgrzymki.md), [0028](0028-kontakty-i-dokumenty-pielgrzymki.md), [0041](0041-opiekun-grupy-jako-relacja.md), [0044](0044-funkcja-uczestnika-i-opiekun-grupy.md), [0048](0048-czat-pielgrzymki.md)
