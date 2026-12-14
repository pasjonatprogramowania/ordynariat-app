# ADR-0074: Menu szuflady — ukrywanie i kolejność zakładek

- **Status:** Zatwierdzony
- **Data:** 2026-12-08
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** issue #436, rozszerza rejestr `apps/web/src/app/navTabs.ts` (#365) i przypięcia na pasku (#389); wspólny komponent listy z uchwytem dla #433

## Kontekst

Szuflada (przycisk hamburger, `apps/web/src/app/components/NavDrawer.vue`) pokazuje wszystkie zakładki
w kolejności zapisanej na sztywno w `NAV_TABS`. Użytkownik nie może ukryć zakładki, której nie używa
(np. „Dokumenty”, „Aktualności”, „Zapisane offline”), ani zmienić kolejności pozycji.

Ograniczenia, które wymuszają konkretny kształt rozwiązania:

- Użytkownicy: osoby nietechniczne, 30–70 lat, na telefonie. Duże pola dotykowe (min. 44×44 px, AGENTS.md § 14).
- Użycie w terenie bez zasięgu: preferencje muszą działać offline, bez zapisu na serwerze.
- Przypięcia na pasku (#389) mają już model „osobny zapis dla gościa i zalogowanego”. Menu ma działać tak samo,
  żeby użytkownik nie musiał się uczyć dwóch zasad.
- Lista 17 zakładek w szufladzie to za dużo, żeby każda potrzebowała osobnego ekranu.
- Dotyk: przeciąganie HTML5 (`draggable`) nie działa na dotyku w Safari iOS ani w Android WebView, więc
  pozycje trzeba dało się przesunąć także przyciskami.

## Decyzja

Przyjmujemy **preferencję widoczności i kolejności**, która zmienia tylko szufladę. Pasek dolny, trasy
i uprawnienia pozostają bez zmian.

1. **Model ukrycia.** Zakładka ukryta w szufladzie (`hidden`) znika z sekcji szuflady, ale:
   - pozostaje na pasku, jeśli jest przypięta (pasek ma własną listę z #389),
   - pozostaje dostępna pod swoją trasą (bezpośredni adres, link z treści). Ukrycie nie kasuje trasy ani nie zmienia `meta` tras.
2. **Zawsze widoczne pozycje.** Pozycje spoza rejestru `NAV_TABS` (Ustawienia, Zainstaluj, Wyloguj / Zaloguj)
   nie są w rejestrze, więc nie da się ich ukryć. Zasada jest egzekwowana strukturą, a nie dodatkowym warunkiem.
3. **Minimum jednej widocznej zakładki.** Zmiana, po której w sesji nie zostałaby ani jedna widoczna
   zakładka (sekcje razem), jest odrzucana. Odczyt uszkodzonego zapisu z zerem widocznych wraca do pełnej listy
   (jak `effectivePinnedIds` dla paska).
4. **Kolejność.** Zapis to pełna permutacja rejestru (`order`). Przesunięcie działa tylko w obrębie sekcji
   (ogólne / pielgrzymka), więc sekcje zachowują podział. Zakładki spoza szuflady w danej sesji (np. opinia
   anonimowa, gdy funkcja jest wyłączona) zachowują swoje miejsca w `order`. Nieznane identyfikatory są pomijane, brakujące dopisywane
   na końcu w kolejności domyślnej.
5. **Zakres zapisu.** Osobno dla gościa i zalogowanego, tak jak przypięcia (#389). Klucze wersjonowane:
   `ordynariat:menu-tabs:v1` (zalogowany) i `ordynariat:menu-tabs:guest:v1` (gość). Wartość to JSON
   `{ "order": string[], "hidden": string[] }`. Zapis wyłącznie w `localStorage`; brak zapisu na serwerze
   (poza zakresem #436).
6. **Interakcja w Ustawieniach.** Każdy wiersz ma: uchwyt do przeciągania (44×44 px, `touch-action: none`,
   ukryty przed czytnikiem i klawiaturą), przełącznik widoczności z nazwą zakładki oraz przyciski „w górę” / „w dół”
   z etykietami (czytnik ekranu, klawiatura). Przyciski są jedyną drogą klawiaturową do zmiany kolejności.
   Przeciąganie opiera się na zdarzeniach wskaźnika (`pointer*`), nie na HTML5 DnD.
7. **Wspólny komponent.** Lista z uchwytem (`ReorderList`) jest jedna dla menu (#436) i dla kolejności
   przypiętych zakładek (#433). Logika zmiany kolejności (`reorderVisible`) jest czystą funkcją w `navTabs.ts`.
8. **Przywracanie.** Przycisk „Przywróć domyślne menu” zapisuje domyślne menu dla bieżącego zakresu
   (kolejność z rejestru, bez ukryć). Zapis nie znika, więc odczyt zawsze zwraca pełny, poprawny stan.

## Konsekwencje

### Pozytywne

- Użytkownik dostaje szufladę dopasowaną do siebie bez zmiany kodu i bez zapisu na serwerze, działa offline.
- Ukrycie w szufladzie nie psuje paska ani linków: jedna zasada „szuflada ≠ pasek” obowiązuje w całej aplikacji.
- Testy reguł (`hidden`, minimum, kolejność w sekcji, migracja zapisu) są czyste i nie wymagają routera.
- Komponent listy jest wspólny z #433, więc nie powstają dwie implementacje przeciągania.

### Negatywne / koszty

- Preferencje są per urządzenie i per zakres. Użytkownik, który zmienia telefon, zaczyna od domyślnych ustawień.
  Zapis na serwerze to osobna decyzja (nowa kolekcja, migracja, RODO) i nie jest tu wprowadzana.
- Nowa zakładka dodana do rejestru trafia na koniec swojej sekcji, nie na konkretne miejsce. Świadomy kompromis,
  zgodny z zasadą „migracja nie zgaduje”.
- Wiersz ma cztery elementy sterujące (uchwyt, przełącznik, dwa przyciski). Na 360 px etykieta zakładki się zawija.
  Akceptowane, bo ekran jest na Ustawieniach, nie na pasku.
- Przeciąganie pointerem wymaga testu E2E z ręcznym sterowaniem myszą; przyciski góra/dół są drogą zastępczą
  i muszą być pokryte testem.

### Neutralne

- Ustawienia nie są częścią kontraktu API ani bazy. Usunięcie funkcji nie wymaga migracji danych, tylko czyszczenia kluczy `localStorage`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zapis preferencji w PocketBase (kolekcja per użytkownik) | Nowa kolekcja i reguły dostępu, zależność od sieci (sprzeczne z użyciem bez zasięgu). Do rozważenia osobno, gdy będzie wymóg synchronizacji między urządzeniami. |
| Tylko ukrywanie, bez kolejności | Issue #436 wymaga obu funkcji; kolejność jest częścią tego samego zapisu. |
| HTML5 `draggable` / drag and drop | Nie działa dotykiem na iOS Safari i w Android WebView. Przyciski góra/dół i tak są wymagane dla klawiatury. |
| Biblioteka typu SortableJS | Nowa zależność dla jednej listy. Własny komponent ma kilkadziesiąt linii i jest testowalny. |
| Ukrycie także z trasy (404 / przekierowanie) | Łamie linki z treści i bezpośrednie adresy. Issue #436 wymaga, żeby trasa działała. |

## Powiązane

- Issue #436 (ten ADR), #433 (kolejność przypiętych na pasku), #365 (rejestr zakładek), #389 (przypinanie na pasku)
- [ADR-0071](0071-rag-v1-indeks-pelnotekstowy.md) — format i status zatwierdzania przez merge PR
- `apps/web/src/app/navTabs.ts`, `apps/web/src/stores/pinnedTabs.ts` — wzorzec zapisu gość / zalogowany
- `AGENTS.md` § 14 — strefa dotyku 44×44 px, mobile-first
