# Scenariusze testowe — Ordynariat App

> Zakres: aplikacja pielgrzyma (`apps/web`), panel organizatora (`apps/admin`),
> PocketBase (`apps/api`). Każdy scenariusz ma krok, oczekiwany wynik i sposób
> weryfikacji. Testy oznaczone **[auto]** mają odpowiednik w Vitest/Playwright,
> pozostałe są manualne do czasu dodania automatu.

## 0. Środowisko

- `docker compose up -d` albo lokalny PocketBase 0.40.5 na `:8091`.
- `npm run pb:seed && npm run pb:seed:pilgrimages`.
- `npm run dev` (web `:5173`), `npm run dev:admin` (`:5174/admin/`).
- Konta: `reviewer@example.com` (admin, OTP przez `GET /api/ordynariat/test/last-otp`).
- Viewporty: 360×640, 390×844, 768×1024, 1440×900; motyw jasny i ciemny.

## 1. Uwierzytelnianie OTP

| ID   | Kroki                                                   | Oczekiwany wynik                                             |
| ---- | ------------------------------------------------------- | ------------------------------------------------------------ |
| A-01 | Wejdź na `/logowanie`, wpisz niepoprawny e-mail, wyślij | Walidacja bez żądania HTTP; komunikat przy polu              |
| A-02 | Wpisz poprawny e-mail, wyślij                           | Przejście na `/logowanie/kod`; e-mail widoczny; licznik 60 s |
| A-03 | Odśwież stronę na ekranie kodu                          | E-mail, `otpId` i licznik przetrwały (localStorage)          |
| A-04 | Wpisz kod zły, potem poprawny                           | Błąd bez wylogowania; poprawny kod loguje i czyści stan OTP  |
| A-05 | Po zalogowaniu odśwież stronę                           | Sesja odtworzona; brak migotania ekranu logowania            |
| A-06 | Wyloguj, wejdź na `/moje-konto`                         | Widok 404 (zakładka usunięta w #650), brak danych prywatnych |
| A-07 | 6 błędnych kodów pod rząd                               | Limit/cooldown działa; brak ujawnienia, czy konto istnieje   |
| A-08 | Wyślij kod na nieistniejący e-mail                      | Ta sama odpowiedź co dla istniejącego (brak enumeracji kont) |

## 2. Kontekst pielgrzymki (web + admin)

| ID   | Kroki                                      | Oczekiwany wynik                                                   |
| ---- | ------------------------------------------ | ------------------------------------------------------------------ |
| C-01 | Wybierz pielgrzymkę w nagłówku (web)       | Plan/śpiewnik/modlitwy/mapa ładują dane tej pielgrzymki            |
| C-02 | Przełącz pielgrzymkę, mając otwarty plan   | Lista czyści się i ładuje nowe dane; brak starych punktów          |
| C-03 | Admin: wejdź w `/admin/plan` bez kontekstu | Baner „najpierw wybierz pielgrzymkę”; brak edycji                  |
| C-04 | Admin: wybierz pielgrzymkę w hamburgerze   | Nazwa, daty i select widoczne w menu; nagłówek nie jest zasłonięty |
| C-05 | Admin: odśwież stronę z `/admin/punkty`    | Kontekst z localStorage; strona ładuje punkty bez redirectu        |
| C-06 | Admin: wyloguj, otwórz menu                | Wszystkie panele poza logowaniem są szare/nieklikalne              |

## 3. Plan pielgrzymki (web)

| ID   | Kroki                              | Oczekiwany wynik                                            |
| ---- | ---------------------------------- | ----------------------------------------------------------- |
| P-01 | Otwórz `/plan` przy pustych danych | Skeleton w trakcie, potem EmptyState/banner                 |
| P-02 | Otwórz plan Lourdes                | 12 dni, wydarzenia posortowane po dacie i godzinie          |
| P-03 | Kliknij wydarzenie                 | Szczegóły zgodne z API; powrót do planu                     |
| P-04 | Sprawdź strefę czasową             | Godziny zgodne z `Europe/Warsaw`; brak przesunięcia o 1–2 h |
| P-05 | Wydruk planu                       | `window.print` otwiera podgląd bez pustych sekcji           |

## 4. Mapa

| ID   | Kroki                                  | Oczekiwany wynik                                                                                                     |
| ---- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| M-01 | Otwórz `/mapa` dla Lourdes             | Markery MDI (bez zepsutych PNG), brak linii łączącej punkty                                                          |
| M-02 | Wyłącz kategorię „Parking”             | Liczba markerów spada o 4; `aria-pressed=false`                                                                      |
| M-03 | Kliknij „Dopasuj mapę”                 | Widok obejmuje widoczne punkty z paddingiem                                                                          |
| M-04 | Kliknij „Ukryj listę”, potem ikonę oka | Lista znika i mapa rośnie; ukrycie mapy zostawia listę i pasek; oba panele nigdy nie znikają naraz                   |
| M-05 | Kliknij marker                         | Popup z nazwą, opisem i linkiem do nawigacji; HTML z API escapowany                                                  |
| M-06 | Zezwól/odmów geolokalizacji            | Punkt „Moja lokalizacja” albo czytelny komunikat błędu                                                               |
| M-07 | Offline                                | Kafelki nie są cache'owane; widoczny komunikat, lista punktów działa                                                 |
| M-08 | 360×640                                | Filtry przewijalne, przyciski min. 44 px, brak poziomego scrolla                                                     |
| M-09 | Wpisz frazę w wyszukiwarkę             | Lista filtruje bez wielkości liter i diakrytyków; wyczyszczenie przywraca pełną listę; brak trafień ma czytelny stan |

## 5. Admin — pielgrzymki

| ID    | Kroki                                  | Oczekiwany wynik                                       |
| ----- | -------------------------------------- | ------------------------------------------------------ |
| AD-01 | „Nowa pielgrzymka” → zapisz puste pola | Walidacja, dialog otwarty, brak żądania                |
| AD-02 | Wypełnij poprawnie, zapisz             | Rekord w API, lista odświeżona, toast sukcesu          |
| AD-03 | Edytuj nazwę/daty, zapisz              | Zmiany widoczne w nagłówku i na liście                 |
| AD-04 | Usuń pielgrzymkę z uczestnikami        | Potwierdzenie; po usunięciu brak osieroconych rekordów |
| AD-05 | Ustaw jako aktywną                     | Kontekst w hamburgerze i localStorage się zmienia      |
| AD-06 | 360 px                                 | Karta w kolumnie: nazwa, daty, badge, akcje w kolumnie |

## 6. Admin — plan

| ID    | Kroki                                   | Oczekiwany wynik                                      |
| ----- | --------------------------------------- | ----------------------------------------------------- |
| AP-01 | Dodaj dzień (numer, data, tytuł, trasa) | Dzień na liście, sortowanie po numerze                |
| AP-02 | Dodaj wydarzenie do dnia                | Slug z tytułu, godzina zapisana, event widoczny       |
| AP-03 | Edytuj/usuń wydarzenie                  | Zmiana w API; usunięcie z potwierdzeniem              |
| AP-04 | Usuń dzień z wydarzeniami               | Blokada z komunikatem o liczbie wydarzeń              |
| AP-05 | Odśwież po edycji                       | Dane z API, bez duplikatów                            |
| AP-06 | 360 px                                  | Formularze bez overflow; przyciski akcji na dole dnia |

## 7. Admin — punkty mapy

| ID    | Kroki                                       | Oczekiwany wynik                                             |
| ----- | ------------------------------------------- | ------------------------------------------------------------ |
| AM-01 | „Nowy punkt” → wklej `43.298591, -0.384441` | Pola lat/lng wypełnione; zapis poprawny                      |
| AM-02 | Wklej URL Google Maps z `@lat,lng`          | Współrzędne sparsowane                                       |
| AM-03 | Wklej tekst bez liczb                       | Walidacja, brak zapisu                                       |
| AM-04 | Kategoria pusta/poprawna                    | Zapis i filtr kategorii                                      |
| AM-05 | Edytuj/usuń punkt                           | Zmiana w API, lista odświeżona                               |
| AM-06 | 360 px                                      | Karta punktu, akcje w kolumnie, dialog bez poziomego scrolla |

## 8. Ustawienia i motyw

| ID   | Kroki                            | Oczekiwany wynik                                        |
| ---- | -------------------------------- | ------------------------------------------------------- |
| S-01 | Przełącz motyw                   | Tło, karty, menu, pola i etykiety zmieniają się spójnie |
| S-02 | Wybierz 137% czcionki            | Root, body, przyciski i inputy skalują się (min. 16 px) |
| S-03 | Odśwież stronę                   | Preferencje zapamiętane                                 |
| S-04 | Otwórz dropdown w dark mode      | Menu ciemne, tekst jasny                                |
| S-05 | Sprawdź etykiety pól w dark mode | Czytelne, bez czarnego tekstu na ciemnym tle            |

## 9. Offline / PWA

| ID   | Kroki                             | Oczekiwany wynik                               |
| ---- | --------------------------------- | ---------------------------------------------- |
| O-01 | Zainstaluj PWA, uruchom offline   | Powłoka aplikacji działa; dane z cache         |
| O-02 | Offline: plan, śpiewnik, modlitwy | Ostatnie dane z cache; skeleton nie wisi       |
| O-03 | Offline: mapa                     | Komunikat o braku sieci; lista punktów działa  |
| O-04 | Powrót online                     | Dane odświeżone; service worker nie blokuje UI |
| O-05 | Nowa wersja SW                    | Baner „nowa wersja” + świadome odświeżenie     |

## 10. Bezpieczeństwo / RODO

| ID   | Kroki                                                                                                                               | Oczekiwany wynik                                                                                                                               |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | Użytkownik A próbuje odczytać dane B                                                                                                | 403/404; brak danych w odpowiedzi                                                                                                              |
| R-02 | E-maile w tabeli uczestników                                                                                                        | Maskowane (`j***@example.com`)                                                                                                                 |
| R-03 | Kody OTP w logach/odpowiedziach                                                                                                     | Brak poza testowym endpointem w dev                                                                                                            |
| R-04 | `v-html` w treściach z API                                                                                                          | Brak; tekst renderowany jako plain text                                                                                                        |
| R-05 | Popupy Leaflet z danymi API                                                                                                         | HTML escapowany                                                                                                                                |
| R-06 | Eksport danych                                                                                                                      | Tylko na żądanie, po potwierdzeniu                                                                                                             |
| R-07 | Wpisz w wyszukiwarki (`/spiewnik`, `/modlitwy`, admin: uczestnicy i użytkownicy) ładunki: `" \|\| 1=1 \|\| "`, `\ % \"`, 500 znaków | Brak HTTP 5xx i wyjątków strony; pole dalej działa; dla OR brak trafień (pusty stan po polsku) **[auto]** `tests/e2e/filter-injection.spec.ts` |

### 10.1 Funkcje aplikacji per grupa (ADR-0093)

Automat: `tests/e2e/group-feature-flags.spec.ts` **[auto]** (Chromium, 390×844), reguły API: `tests/integration/group-feature-flags.test.mjs` **[auto]**.

| ID   | Kroki                                                              | Oczekiwany wynik                                                      |
| ---- | ------------------------------------------------------------------ | --------------------------------------------------------------------- |
| G-01 | Admin: `/admin/grupy` → „Funkcje” grupy A, wyłącz Dokumenty i Mszę | Zapis; w wierszu grupy A „Wyłączone: 2”, grupa B „Wszystkie włączone” |
| G-02 | Pielgrzym A: otwórz szufladę                                       | Brak Dokumentów i Mszy; Plan widoczny                                 |
| G-03 | Pielgrzym A: wejdź na `/dokumenty` i `/msza` z adresu              | Przekierowanie na `/plan` i komunikat „wyłączona dla Twojej grupy”    |
| G-04 | Pielgrzym A: przypięte tylko Dokumenty i Msza                      | Pasek pokazuje domyślne zakładki (Plan…), nie jest pusty              |
| G-05 | Pielgrzym B (inna grupa): szuflada i `/msza`                       | Obie zakładki widoczne, trasa działa                                  |
| G-06 | Opiekun A: `/admin/grupy`; PATCH `disabled_features` przez API     | Brak akcji „Funkcje”; API odmawia                                     |
| G-07 | Admin włącza z powrotem; pielgrzym A odświeża                      | Zakładki wracają                                                      |
| G-08 | Pielgrzym A offline po wcześniejszym wczytaniu flag                | Ostatnia znana konfiguracja (cache); test jednostkowy store'u         |

## 11. Wydajność i dostępność

| ID   | Kroki                                  | Oczekiwany wynik                                 |
| ---- | -------------------------------------- | ------------------------------------------------ |
| Q-01 | `npm run build`, sprawdź initial JS    | ≤ 275 kB gzip (ADR-0094); raport w PR            |
| Q-02 | Lighthouse mobile                      | LCP < 2,5 s, CLS < 0,1, a11y ≥ 90                |
| Q-03 | Klawiatura: przejdź przez formularz    | Focus widoczny, kolejność logiczna, Enter wysyła |
| Q-04 | Czytnik ekranu: skeleton i empty state | Skeleton `aria-hidden`, empty state ogłoszony    |
| Q-05 | 200% zoom                              | Brak poziomego scrolla, treść nie ucina się      |

## 12. Regresja przed wydaniem

- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm run test`
- [ ] `npm run build`
- [ ] `npm run test:integration` (PocketBase w kontenerze)
- [ ] `npm run test:e2e` (Playwright)
- [ ] Seed idempotentny: drugie uruchomienie nie tworzy duplikatów
- [ ] Brak sekretów w `git diff`
