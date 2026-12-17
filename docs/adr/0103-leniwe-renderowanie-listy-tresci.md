# ADR-0103: Leniwe renderowanie list treści w aplikacji pielgrzyma

- **Status:** Proponowany
- **Data:** 2026-12-17
- **Decydenci:** agent AI w ramach zadania #568 (do zatwierdzenia przez właściciela repozytorium)
- **Dotyczy:** `apps/web/src/views/PrayersView.vue`, `apps/web/src/views/SongbookView.vue`, `apps/web/src/composables/useLazyRows.ts`, ADR-0022, ADR-0023, ADR-0057, ADR-0094, #568

## Kontekst

Listy Modlitwy i Śpiewnika w aplikacji pielgrzyma wczytują treści porcjami
(`q-infinite-scroll`, strony po 30 prywatnie / 200 publicznie) i renderują w DOM
wszystkie już wczytane wiersze. Po dłuższym przewijaniu na telefonie w drzewie
zostają setki `q-item`ów, choć widoczne jest kilkanaście. Każdy wiersz śpiewnika
liczy dodatkowo pierwsze akordy z pełnych wersów (`firstChords`), a wiersz
modlitwy dzieli treść na fragmenty podświetlenia.

Issue #568 proponuje dwa warianty:

- **A** — lekki indeks listy (same metadane) i dociąganie pełnych rekordów dla
  widocznych pozycji,
- **B** — pozostanie przy paginacji pełnych stron i dodanie leniwego
  renderowania.

Wariant A zmienia kontrakt listy, od którego zależą ranking `rankSearchHits`
(pola `lines`/`body`), snippety wyników, chipy akordów oraz migawka offline
(ADR-0079). Wymagałby też nowego typu/dekodera/repozytorium i aktualizacji
ADR-0022 pkt 9. `@vueuse/core` jest dziś zależnością wyłącznie panelu admina
(ADR-0057). Budżet initial JS (ADR-0094) wynosi 275 kB gzip i nie może rosnąć
(stan przed zmianą: 238,5 kB).

## Decyzja

Przyjmujemy **wariant B** z issue #568: zachowujemy dotychczasowy kontrakt
pobierania (paginacja pełnych stron 30/200, `q-infinite-scroll`, cache stron
w `packages/api-client`) i dodajemy **leniwe renderowanie wierszy** list
Modlitwy i Śpiewnika.

Kontrakt:

1. Wiersz listy (`q-item`) powstaje od razu z tytułem (dostępna nazwa linku
   i orientacja w liście), ale snippet, chipy kategorii/akordów i metadane
   renderują się dopiero, gdy wiersz wejdzie w viewport lub w zasięg
   `rootMargin: '200px 0px'`.
2. Wykrywanie realizuje composable `useLazyRows` (`apps/web/src/composables/useLazyRows.ts`)
   oparty o **natywny `IntersectionObserver`**: jeden obserwator na widok,
   jednokrotne ujawnienie wiersza, `unobserve` po przecięciu.
3. Brak `IntersectionObserver` (starsza przeglądarka, SSR, część testów) oznacza
   brak leniwości: wszystkie wiersze są widoczne. To ta sama zasada co w
   `useProgressiveList` z ADR-0057.
4. Nie dodajemy `@vueuse/core` do `apps/web`. Ujawnione wiersze pozostają
   widoczne do końca życia widoku (zbiór kluczy), więc ponowne przewijanie nie
   tworzy nowych obserwatorów ani nie pobiera danych.
5. Pobieranie danych pozostaje bez zmian: kolejna strona leci tylko z
   `q-infinite-scroll`, dedupe po `slug` i licznik stron pilnują braku
   podwójnych żądań.

## Konsekwencje

### Pozytywne

- Mniejszy DOM i mniej pracy w wierszach poza ekranem (segmentacja snippetów,
  liczenie akordów, chipy) bez zmian kontraktu API.
- Ranking, snippety, wyszukiwanie serwerowe i tryb offline działają dalej bez
  zmian; żaden test kontraktu stron nie wymaga przepisania.
- Zero nowych zależności i zero wzrostu initial JS (composable trafia do
  leniwych chunków widoków).
- Jednokrotne ujawnianie i `unobserve` ograniczają liczbę obserwowanych
  elementów do tych faktycznie przewiniętych.

### Negatywne / koszty

- Wiersze poza ekranem nie mają pełnej treści do czasu przewinięcia; czytnik
  ekranu i wyszukiwanie w przeglądarce widzą tytuł, nie snippet.
- Wysokość placeholdera jest przybliżona (stała `min-height`), więc ujawnienie
  wiersza może minimalnie przesunąć treść poniżej; `rootMargin` 200 px sprawia,
  że dzieje się to poza viewportem.
- Wariant A (lekki indeks) pozostaje niezrealizowany; przy tysiącach pozycji
  nadal pobieramy pełne strony zamiast metadanych. To dług do spłaty oddzielnym
  zadaniem, jeśli pomiar pokaże, że transfer jest wąskim gardłem.

### Neutralne

- Zbiór ujawnionych kluczy rośnie z liczbą przewiniętych pozycji w obrębie
  widoku (same identyfikatory, bez DOM).
- `q-item` i jego link `to` istnieją zawsze, także dla niewidocznego wiersza.
- ADR-0057 pozostaje bez zmian: dotyczy `@vueuse/core` w panelu admina.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| `@vueuse/core` w `apps/web` (`useIntersectionObserver`/`useElementVisibility`) | Nowa zależność w web mimo tego, że `IntersectionObserver` jest funkcją przeglądarki; ADR-0057 dopuszcza vueuse tylko w adminie; narzut na bundle niezgodny z budżetem ADR-0094. |
| Wariant A: lekki indeks + dociąganie pełnych rekordów | Zmienia kontrakt listy i cache; ranking `rankSearchHits`, snippety, chipy akordów i offline potrzebują `lines`/`body`; wymaga nowego typu/dekodera/repozytorium i zmian ADR-0022 (znacznie większy zakres i ryzyko regresji). |
| `QVirtualScroll` / `useVirtualList` | Wymaga stałej wysokości wierszy; wiersze zmieniają wysokość przy zawijaniu chipów na telefonie i łamią naturalny scroll `q-infinite-scroll`; w ADR-0057 odrzucony dla list admina z powodów dostępności. |
| CSS `content-visibility: auto` | Nie opiera się na `IntersectionObserver` (brak kontroli `rootMargin`), zachowanie zależne od przeglądarki i trudniejsze do przetestowania; nie spełnia wymagania wykrywania przecięcia z issue. |
| Progresywne ujawnianie po limicie (jak `useProgressiveList`) | Ukrywałoby wiersze także będące na ekranie po skoku do kotwicy/końca listy; obserwacja per wiersz daje dokładniejsze ujawnianie bez sztucznego limitu. |

## Powiązane

- Issues: #568
- Dokumentacja: `docs/adr/0022-zbiorczy-import-tresci-paginacja-youtube.md`,
  `docs/adr/0023-jakosc-tresci-kategorie-wyszukiwanie.md`,
  `docs/adr/0057-progresywne-renderowanie-list-admina-vueuse.md`,
  `docs/adr/0079-zapis-offline-bez-panelu.md`, `docs/adr/0094-budzet-initial-js-275-kb.md`,
  `docs/architecture/wydajnosc.md`
