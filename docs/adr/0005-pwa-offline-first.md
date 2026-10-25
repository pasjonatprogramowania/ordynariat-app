# ADR-0005: PWA offline-first ze strategią stale-while-revalidate

- **Status:** Zatwierdzony (punkt 4 — biblioteka `idb` — skorygowany przez ADR-0017)
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/web`, `vite.config.ts`, `infra/caddy`

## Kontekst

Aplikacja jest używana **na trasie pielgrzymki**: w terenie, w lesie, w małych
miejscowościach, przy słabym zasięgu i roamingu. Użytkownik potrzebuje planu dnia,
modlitw, śpiewnika z chwytami i mapy punktów **natychmiast i bez internetu**.
Jednocześnie wymaganie właściciela brzmi: „odpowiednio włączać i renderować UI
z minimalnym poślizgiem czasowym".

Prototyp (`legacy/pielgrzym-vue`) już realizuje tę filozofię w warstwie danych:
start z `localStorage`/bundla, a sieć tylko odświeża w tle z limitem 2,5 s
(`src/stores/library.js`, `src/api.js`). To jest dobry wzorzec i **zostaje zachowany**.
Czego brakuje:

1. Service worker obsługuje tylko app shell; brak strategii cache dla API.
2. Ścieżki w `public/sw.js` i manifest używają `./` przy `base: './'` — do weryfikacji
   i uporządkowania (znalezione w audycie, zadanie `F-0x`).
3. Brak wersjonowania cache i strategii aktualizacji (użytkownik nie wie, że jest nowa wersja).
4. Brak obsługi stanu offline w UI (użytkownik nie odróżnia „brak danych" od „brak sieci").
5. Zapisy (np. deklaracja udziału) wykonane offline nie są kolejkowane.

## Decyzja

**Przyjmujemy model offline-first: aplikacja startuje z danych lokalnych i renderuje
natychmiast, a sieć służy do odświeżania i synchronizacji w tle.** Realizacja przez
`vite-plugin-pwa` z Workbox (generowanie service workera i precache manifestu).

Konkretnie:

1. **App shell precache** — wszystkie statyczne assety (JS, CSS, fonty, ikony) w precache
   z wersjonowaniem po hashu treści. Aplikacja otwiera się bez sieci.
2. **API:** strategia `NetworkFirst` z timeoutem **3 s** dla danych konfiguracyjnych
   pielgrzymki (plan, pieśni, modlitwy, punkty), z fallbackiem do cache.
   `CacheFirst` dla zasobów niezmiennych (treści pieśni po `updated_at`).
   `NetworkOnly` dla wszystkiego, co dotyczy zapisu i uwierzytelniania
   (OTP, tokeny) — **nigdy nie cache'ujemy odpowiedzi z danymi osobowymi**.
3. **Warstwa danych:** repozytoria w `packages/api-client` stosują wzorzec
   **stale-while-revalidate z twardym limitem czasu** — zwracają dane z cache
   natychmiast (`Promise` rozwiązywany synchronicznie z persystencji), a odświeżenie
   z API dzieje się w tle i aktualizuje store. UI nigdy nie czeka na sieć, żeby
   cokolwiek pokazać, jeśli dane są w cache.
4. **Zapis offline:** operacje zapisu (zapis na pielgrzymkę, uzupełnienie danych)
   trafiają do kolejki w IndexedDB (`idb`) ze znacznikiem czasu i identyfikatorem
   idempotencji. Kolejka jest opróżniana po odzyskaniu sieci. Konflikt rozstrzyga
   serwer (ostatni zapis wygrywa) — z jawnym komunikatem w UI, jeśli zapis został odrzucony.
5. **Aktualizacja aplikacji:** `registerType: 'prompt'` — nowy service worker czeka,
   a UI pokazuje pasek „Dostępna nowa wersja — odśwież". **Nie stosujemy
   `skipWaiting` automatycznie**, bo przerwanie pracy w połowie wypełniania formularza
   jest gorsze niż chwilowe opóźnienie aktualizacji.
6. **Wskaźnik stanu sieci** w nagłówku (`online`/`offline`) + informacja „dane mogą być
   nieaktualne od HH:MM" przy danych z cache. Użytkownik musi wiedzieć, na co patrzy.
7. **Budżet wydajnościowy** (pilnowany testem w CI, zadanie `D-0x`):
   - LCP < 2,5 s na 4G (mobile), TTI < 3,5 s,
   - rozmiar initial JS < 250 kB gzip,
   - brak przesunięć layoutu (CLS < 0,1) — fonty z `font-display: swap` i preloadem.
8. **`TZ` i czas:** znaczniki „ostatnia aktualizacja" zapisywane w UTC, prezentowane
   w czasie lokalnym urządzenia.

## Konsekwencje

### Pozytywne

- Aplikacja działa w lesie bez zasięgu — to jest wymaganie produktowe, nie „nice to have".
- Brak ekranu ładowania przy starcie dla powracającego użytkownika (dane z cache).
- Aktualizacja nie psuje pracy w toku (tryb `prompt`).
- Jeden mechanizm offline dla obu aplikacji (pielgrzym, admin) — mniej kodu do utrzymania.

### Negatywne / koszty

- **Ryzyko serwowania nieaktualnych danych.** Mitygacja: `NetworkFirst` z krótkim
  timeoutem, wskaźnik „ostatnia aktualizacja", wersjonowanie cache i twarde
  `NetworkOnly` dla danych osobowych oraz zapisów.
- **Service worker komplikuje debugowanie** — „dlaczego widzę starą wersję?".
  Mitygacja: SW rejestrowany wyłącznie w buildzie produkcyjnym (jak w prototypie),
  panel „Stan aplikacji" dla dewelopera, procedura czyszczenia w `CONTRIBUTING.md`.
- **Kolejka zapisów offline to dodatkowa złożoność** (konflikty, duplikaty).
  Mitygacja: idempotencja po stronie API (klucz operacji), ograniczenie kolejki
  do dwóch typów operacji, testy integracyjne na scenariusz „offline → online".
- Cache w przeglądarce zajmuje miejsce — na telefonach z małą pamięcią trzeba
  ograniczyć rozmiar (limit precache, usuwanie starych wersji).

### Neutralne

- PWA na iOS ma ograniczenia (brak pełnego wsparcia powiadomień push, inne limity
  storage) — akceptujemy, aplikacja działa, tylko bez powiadomień.
- Instalacja PWA nie jest wymagana — aplikacja działa też jak zwykła strona.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Aplikacja zawsze online (bez offline) | Wyklucza użycie na trasie pielgrzymki — czyli w głównym scenariuszu. |
| Service worker pisany ręcznie | Prototyp pokazał, że ręczny SW jest trudny do wersjonowania i łatwo o „stary cache na zawsze". Workbox robi to za nas i jest standardem. |
| Aplikacja natywna (Capacitor/React Native) | Podwaja koszt utrzymania, wymaga sklepów i procesu wydawniczego, a wymaganie brzmi „wersja webowa w SPA i dostępna jako PWA". |
| IndexedDB jako główne źródło prawdy (zamiast cache) | Rozjazd danych między urządzeniami i problem z uprawnieniami; serwer musi być źródłem prawdy dla listy uczestników. Cache + kolejka zapisów jest prostsze. |
| `skipWaiting: true` (cicha aktualizacja) | Ryzyko utraty niezapisanych danych w formularzu w trakcie aktualizacji. |

## Powiązane

- [ADR-0004](0004-ui-framework-vuetify.md) — framework nie dostarcza PWA, stąd Workbox
- [ADR-0006](0006-strategia-testow.md) — testy offline
- Issues: `P-01`..`P-10`
