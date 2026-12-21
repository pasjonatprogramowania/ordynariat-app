# ADR-0112: Usunięcie toru Android/Cordova i odtwarzanie mszy w tle (PWA i przeglądarka)

- **Status:** Zatwierdzony
- **Data:** 2026-12-21
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0087](0087-wycofanie-toru-cordova-android-legacy.md), [ADR-0032](0032-cordova-android.md), [ADR-0033](0033-android-audit.md), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), `apps/web/src/stores/liveMass.ts`, `apps/web/src/components/LiveMassMiniBar.vue`, `apps/web/src/views/LiveMassView.vue`, `apps/web/src/App.vue`, issue `#617`

## Kontekst

Decyzją właściciela tor Android/Cordova nie jest już częścią produktu i zostaje traktowany jako **funkcja usunięta** (wcześniejszy [ADR-0087](0087-wycofanie-toru-cordova-android-legacy.md) oznaczał go jedynie jako zamrożony `[LEGACY]`). Jedynym kanałem dostarczenia aplikacji pielgrzyma jest aplikacja webowa (`apps/web`), działająca jako zainstalowane **PWA** oraz bezpośrednio w zwykłej **przeglądarce mobilnej i desktopowej (bez instalacji PWA)**.

Jednocześnie pielgrzymi słuchający tłumaczenia mszy (`/msza`, `#617`) muszą móc zablokować / zgasić ekran telefonu lub przejść do innej zakładki aplikacji (np. Modlitwy, Śpiewnik) bez przerywania strumienia audio. Dotychczasowy element `<audio>` żył lokalnie wewnątrz `LiveMassView.vue`, więc zmiana trasy natychmiast zatrzymywała transmisję.

## Decyzja

Przyjmujemy następujące zasady, zastępując [ADR-0087](0087-wycofanie-toru-cordova-android-legacy.md) (oraz historyczne [ADR-0032](0032-cordova-android.md) i [ADR-0033](0033-android-audit.md)):

1. **Android/Cordova — funkcja usunięta:** tor Cordova nie jest rozwijany, wspierany ani uwzględniany w nowych zadaniach produktowych (np. `#617`). Historyczne odwołania i ewentualne pozostałości katalogowe pozostają poza zakresem zmian zgodnie z `AGENTS.md` § 4.3.
2. **Jedyny kanał dostarczenia:** `apps/web` w dwóch równorzędnych trybach — zainstalowane **PWA** oraz zwykła **przeglądarka (bez PWA)**.
3. **Trwały odtwarzacz `/msza` niezależny od widoku (`useLiveMassStore`):**
   - jeden element `<audio>` (`preload="none"`, `playsinline`, `webkit-playsinline`, `data-testid="live-mass-audio"`) jest tworzony i utrzymywany w Pinia store poza cyklem życia `LiveMassView.vue`,
   - odmontowanie widoku `/msza` (np. przejście do Śpiewnika lub Modlitw) nie przerywa odtwarzania; poza trasą `msza` wyświetla się leniwie ładowany mini-pasek (`LiveMassMiniBar.vue` przez `defineAsyncComponent`),
   - **Media Session API:** pełne `MediaMetadata` (tytuł, organizator, ikony aplikacji z manifestu PWA), synchronizacja `playbackState` (`playing` / `paused` / `none`) oraz obsługa przycisków `play` / `pause` / `stop` na ekranie blokady,
   - **Przerwania i tło:** zewnętrzny `pause` (np. połączenie telefoniczne, odłączenie słuchawek) przełącza odtwarzacz w stan `paused` z możliwością szybkiego wznowienia; `visibilitychange` wstrzymuje odpytywanie statusu (`/status`) przy ukrytym ekranie i uruchamia ponowne połączenie po powrocie, gdy strumień został przerwany; zdarzenie `online` uruchamia reconnect,
   - **Opcjonalny `Wake Lock`:** przełącznik „Nie wygaszaj ekranu” (tylko gdy przeglądarka wspiera `navigator.wakeLock`), domyślnie wyłączony, jako zapas dla urządzeń agresywnie usypiających przeglądarkę.

## Konsekwencje

### Pozytywne

- Spójna dokumentacja ADR: Cordova jest jednoznacznie oznaczona jako usunięta, bez rozbieżności z backlogiem (`#617`).
- Transmisja mszy działa ze zgaszonym ekranem zarówno w PWA, jak i w zwykłej przeglądarce bez instalacji.
- Zmiana zakładki podczas mszy nie przerywa dźwięku, a `LiveMassMiniBar` jest ładowany leniwie (brak obciążenia initial JS).

### Negatywne / koszty

- Na systemach iOS/Android zachowanie po zgaszeniu ekranu w przeglądarce zależy od polityki oszczędzania energii urządzenia (dlatego dostępny jest opcjonalny `Wake Lock`).
- Wzorzec `Media Session API` nie jest dostępny w bardzo starych przeglądarkach — wtedy dźwięk nadal gra bez przycisków na ekranie blokady.

### Neutralne

- Historyczny katalog `src-cordova/` nie jest usuwany w ramach tego ADR (`AGENTS.md` § 4.3).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Utrzymywanie osobnego odtwarzania w tle dla Android/Cordova (`#617`) | Funkcja Cordova została usunięta; nie utrzymujemy równoległego toru natywnego. |
| Element `<audio>` wyłącznie w `LiveMassView.vue` | Zmiana zakładki (np. do Modlitw lub Śpiewnika) natychmiast przerywałaby transmisję. |
| Service Worker jako odtwarzacz audio | Service Worker nie może utrzymywać ciągłego strumienia audio (`HTMLAudioElement` żyje w oknie aplikacji). |

## Powiązane

- Issues: `#617`, `#583`
- ADR-y: [ADR-0087](0087-wycofanie-toru-cordova-android-legacy.md), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0094](0094-budzet-initial-js-275-kb.md)
