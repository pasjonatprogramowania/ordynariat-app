# ADR-0075: Dolny pasek — kolejność przypiętych zakładek i limit 7

- **Status:** Zatwierdzony
- **Data:** 2026-12-08
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** issue #433, issue #365 (przypinanie); `apps/web/src/app/navTabs.ts`, `apps/web/src/stores/pinnedTabs.ts`, `apps/web/src/app/components/BottomNav.vue`, `apps/web/src/features/settings/components/BottomNavSettings.vue`

## Kontekst

Ustawienia → „Dolny pasek” pozwalają przypiąć zakładki z menu (issue #365). Dwa ograniczenia są do usunięcia:

1. **Kolejność jest zablokowana.** `barTabs()` zwraca zakładki w kolejności rejestru `NAV_TABS`, a zapisana lista przypięć jest ignorowana przy wyświetlaniu. Użytkownik nie ułoży paska po swojemu.
2. **Limit 5 jest za mały** dla osób, które korzystają z więcej niż pięciu funkcji. Pięć zakładek z etykietami mieściło się dotąd w 360 px; Z-22 wymaga, żeby pięć pozycji mieściło się także w 320 px bez przewijania.

Ograniczenia, które muszą zostać spełnione:

- Osoby 30–70 lat, obsługa palcem: każdy element sterujący min. 44×44 px (AGENTS.md § 14).
- Zakładki nie mogą się zlewać ani ucinać etykiet do jednej litery.
- Czytnik ekranu i klawiatura muszą mieć pełną drogę zmiany kolejności (przeciąganie jej nie daje).
- Brak nowych zależności, jeśli da się bez nich (AGENTS.md § 7). W repozytorium nie ma biblioteki do przeciągania.
- Zapis zostaje w `localStorage`, osobno dla gościa i zalogowanego (jak dziś). Kolejność między urządzeniami jest poza zakresem.

## Decyzja

Przyjmujemy:

1. **Limit przypięć: 7** (`PINNED_TABS_MAX = 7`). Minimum bez zmian (1). Limit liczy zakładki widoczne w sesji, jak dotąd.
2. **Kolejność paska = kolejność zapisu.** `barTabs(ids, ctx)` zwraca zakładki w kolejności listy przypięć, nie w kolejności menu. Nowa przypięta zakładka trafia na koniec. Domyślne przypięcia zachowują dotychczasową kolejność (Plan, Modlitwa, Śpiewnik, Mapa, Czat).
3. **Przeciąganie w Ustawieniach** dla przypiętych wierszy:
   - uchwyt `mdi-drag` 44×44 px, obsługiwany zdarzeniami wskaźnika (mysz i dotyk), z `touch-action: none` tylko na uchwycie, więc przewijanie listy działa poza nim; uchwyt jest poza tabulatorem (`tabindex="-1"`) i ukryty przed czytnikiem (`aria-hidden`), bo klawiaturę obsługuje pkt 4;
   - po upuszczeniu kolejność zmienia się w store i pasek dolny aktualizuje się od razu, bez przeładowania;
   - bez biblioteki zewnętrznej (własna logika około 40 linii w composable `usePinDrag`).
4. **Alternatywa klawiaturowa:** przyciski „Przesuń w górę” i „Przesuń w dół” 44×44 px z etykietami zawierającymi nazwę zakładki (`aria-label`). Są wyłączone na pierwszej i ostatniej pozycji. Po przesunięciu fokus wraca do tego samego wiersza.
5. **Przewijanie paska powyżej pięciu pozycji:**
   - każda zakładka ma minimalną szerokość **64 px** (`flex: 1 1 0`): pięć zakładek (5 × 64 = 320 px) mieści się w 360 px bez przewijania i rozciąga się na pełną szerokość, a sześć (6 × 64 = 384 px) nie mieści się w 360 px i przewija się;
   - od szóstej zakładki pasek przewija się **poziomo wewnątrz paska**, gdy zakładki nie mieszczą się przy 64 px na zakładkę. Quasar przewija, gdy suma szerokości zakładek przekracza pasek o więcej niż 1 px: sześć zakładek od szerokości poniżej 383 px (6 × 64 = 384), siedem poniżej 447 px (7 × 64 = 448); mechanizm `q-tabs` przełącza się sam;
   - aktywna zakładka jest przewijana do widoku;
   - strona nigdy nie przewija się poziomo.
6. **Zapis:** lista przypięć zapisuje się w tych samych kluczach `localStorage` (`ordynariat:pinned-tabs:v1` i `…:guest:v1`). Nie ma zmiany wersji klucza ani migracji, bo zapis już przechowuje kolejność dopisywania.

## Konsekwencje

### Pozytywne
- Użytkownik układa pasek według własnej kolejności, a zmiana działa od razu i zostaje po odświeżeniu.
- Siedem przypięć zamiast pięciu, bez zmiany wyglądu dla osób z pięcioma zakładkami.
- Pełna droga klawiaturowa i dla czytnika ekranu (przyciski zamiast przeciągania).

### Negatywne / koszty
- **Zmiana zachowania dla istniejących użytkowników:** ich zapisane przypięcia zostały dopisane w kolejności przypinania. Pasek pokaże tę kolejność zamiast kolejności menu. Akceptujemy to bez migracji, bo ta kolejność jest tym, co użytkownik kliknął.
- **Przewijanie poziome przy 6–7 zakładkach:** część zakładek jest poza ekranem i trzeba przewinąć pasek. Progi 383 px i 447 px (pkt 5) są wyliczone z kodu Quasar i szerokości 64 px, nie zmierzone w E2E. E2E sprawdza 360 px (sześć i siedem zakładek przewija się poziomo) oraz 320 px (pięć zakładek bez przewijania, Z-22-03). Przeciąganie dotykiem (CDP) jest sprawdzane tylko w Chromium; WebKit pomija ten test, więc dotyku w Safari E2E nie pokrywa.
- **Etykiety przy 6–7 zakładkach mogą być ucinane wielokropkiem:** przy minimum 64 px na zakładkę dłuższe nazwy (np. „Zapisane offline”) mogą się nie zmieścić. Pełne nazwy są w Ustawieniach. Test E2E sprawdza jednoliniowość tylko dla pięciu zakładek.
- **Uchwyt przeciągania jest niedostępny z klawiatury i dla czytnika ekranu** (`tabindex="-1"`, `aria-hidden`). Ta sama funkcja jest w przyciskach „w górę/w dół” (pkt 4), więc droga klawiaturowa nie ma luki.
- **Zmiana kolejności zapisuje widoczną listę** (ten sam kompromis co przy przypinaniu w `togglePin`): zakładka chwilowo niedostępna w sesji (np. opinia anonimowa po wyłączeniu funkcji) wypada z zapisu przy przeciągnięciu. Nie ma wpływu na gościa, bo jego zakładki konta są w osobnym zapisie.

### Neutralne
- Limit 7 jest liczbą z rekomendacji issue, nie wynikiem pomiarów na urządzeniach. Zmiana limitu wymaga nowego ADR.
- Przełączenie `q-tabs` na tryb przewijany robi Quasar 2.36 automatycznie, gdy suma szerokości zakładek przekracza pasek (`node_modules/quasar/src/components/tabs/QTabs.js`, pomiar sumy dzieci). Nie dodajemy własnej logiki przewijania.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Biblioteka do przeciągania (np. `sortablejs`, `vuedraggable`) | Nowa zależność dla jednego widoku; własny kod pointer-events jest krótszy niż ocena zależności (AGENTS.md § 7). |
| Natywny HTML5 drag and drop | Nie działa dotykiem na części przeglądarek mobilnych. |
| Tylko przyciski „w górę/w dół” | Issue wymaga przeciągania; przyciski zostają jako alternatywa, nie zamiennik. |
| Limit 6 albo 8 | Rekomendacja issue to 7. Zmiana na inną liczbę wymagałaby osobnej decyzji. |
| Zawijanie paska do drugiego wiersza | Dolny pasek ma stałą wysokość 48 px; drugi wiersz zjada treść ekranu. |
| Zmniejszanie etykiet do 10–11 px przy 7 zakładkach | Osoby 30–70 lat, czytelność na pierwszym miejscu (AGENTS.md § 14). |

## Powiązane

- Issues: #433 (ta decyzja), #365 (przypinanie zakładek)
- **ADR-0049 pkt 7** (kolejność dolnego paska = kolejność szuflady `NavDrawer.vue`, status Zatwierdzony) jest **częściowo zastąpiony** przez pkt 2 tej decyzji. Status ADR-0049 nie jest zmieniany w tym PR: zatwierdzonego ADR nie edytujemy bez decyzji właściciela (AGENTS.md § 10.1). Do decyzji: oznaczenie ADR-0049 jako częściowo zastąpionego przez ADR-0075.
- **ADR-0048 pkt 9** opisuje UI słowami „piąta zakładka BottomNav”. To opis stanu sprzed tej decyzji i nie jest zmieniany.
- Dokumentacja: komentarz przy `PINNED_TABS_MAX` w `apps/web/src/app/navTabs.ts` (aktualizowany w tym PR).
