# ADR-0073: Pobieranie modeli offline w tle (Zatrzymaj, Wznów, Przerwij)

- **Status:** Zatwierdzony
- **Data:** 2026-12-08
- **Decydenci:** właściciel repozytorium (issue #432)
- **Dotyczy:** issue #432, [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0061](0061-weryfikator-tlumaczen-maly-model.md), [ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md), `apps/web/src/stores/modelDownloads.ts`, `apps/web/src/components/ModelDownloadControls.vue`, `apps/web/src/features/translator/localTranslator.worker.ts`

## Kontekst

Modele offline (OCR + m2m100, VAD + Whisper, Qwen weryfikatora i asystenta) mają setki MB.
Dziś każdy widok tworzy własny worker i zamyka go przy wyjściu z widoku, więc zmiana
zakładki w aplikacji przerywa pobieranie, a stan postępu ginie. Nie ma pauzy ani anulowania.
Pielgrzym na słabym zasięgu zaczyna od zera.

Ograniczenia:

- Transformers.js sam ustala listę plików modelu i zapisuje każdy plik do Cache API
  (`transformers-cache`) dopiero po pobraniu w całości. Ponowne wywołanie `pipeline`
  pomija pliki, które już są w cache.
- Background Fetch API działa tylko w Chromium; nie ma go w Safari/iOS.
- System telefonu może zamrozić kartę (Page Lifecycle `freeze`). Zamrożona karta nie
  wykonuje kodu, a żądanie sieciowe może zostać zerwane.

## Decyzja

Przyjmujemy **jeden dedykowany worker pobierania, którego właścicielem jest store Pinia
`modelDownloads`**, a nie widok. Service Worker i Background Fetch nie są używane.

1. **Stan poza widokiem.** Store `useModelDownloadsStore` (moduł aplikacji, żyje do
   zamknięcia karty) trzyma worker i stan każdego rodzaju pobierania: `translator`
   (OCR + m2m100), `verifier` (Qwen, wspólny dla weryfikatora i asystenta), `live`
   (VAD + Whisper + m2m100). Stan: `idle | downloading | paused | error | done`, postęp,
   etap, plik, komunikat. Naraz trwa jedno pobieranie (jeden worker, jedno łącze).
2. **Zatrzymaj.** Worker owija `fetch` i `env.fetch` Transformers.js w `AbortController`.
   Żądanie `download-abort` przerywa ruch sieciowy; worker odpowiada `download-aborted`.
   Kompletne pliki zostają w cache.
3. **Wznów** ponawia to samo żądanie pobrania. Transformers.js bierze kompletne pliki
   z cache, więc z sieci schodzą tylko brakujące.
4. **Przerwij** (po potwierdzeniu w `QDialog`) = Zatrzymaj + `download-discard` dla danego
   rodzaju. Usuwane są tylko pliki tego rodzaju: weryfikator — Qwen; msza — Whisper;
   tłumacz — wagi OCR (bez plików runtime) i m2m100, chyba że w cache jest Whisper
   (m2m100 dzieli wtedy msza). Przerwij innego rodzaju w trakcie pobierania jest zablokowane.
   Status wraca do „niepobrane”.
5. **Brak sieci / zamrożenie karty.** Błąd sieci w trakcie pobierania daje stan `error`
   z jasnym komunikatem i przyciskiem `Wznów`. Store nasłuchuje `offline` (pauza) oraz
   `resume`/`visibilitychange`: jeśli worker po zamrożeniu nie odpowiada, wynik i tak kończy
   się błędem sieci, a użytkownik widzi `Wznów`.
6. **iOS/Safari.** Ten sam mechanizm działa wszędzie, bo wymaga tylko Web Workera, `fetch`,
   `AbortController` i Cache API. Fallback nie jest potrzebny: na każdej platformie po
   zamrożeniu karty użytkownik wznawia ręcznie.
7. **Range.** `createResumableFetch` (`features/translator/resumableFetch.ts`) owija `fetch`
   pobierania. Gdy plik modelu zerwie się w połowie, pobrane bajty są już w cache
   `model-partials-v1` (segmenty po 8 MB, zapisywane w trakcie) razem z ETag. Następne żądanie wysyła `Range: bytes=N-`; odpowiedź
   `206` z tym samym ETag jest sklejana w pełny plik `200`, który Transformers.js zapisuje jak
   zwykle. Bez ETag, przy innym ETag albo gdy serwer ignoruje `Range`, plik pobiera się od
   zera. `Przerwij` usuwa też kawałki danego rodzaju.
8. **UI.** Jeden komponent `ModelDownloadControls` (postęp + `Zatrzymaj` / `Wznów` /
   `Przerwij`) w trzech miejscach. Zostaje w `apps/web`, bo admin go nie używa.

## Konsekwencje

### Pozytywne

- Zmiana zakładki nie przerywa pobierania; po powrocie widać aktualny postęp.
- Pauza naprawdę zatrzymuje ruch sieciowy; wznowienie nie pobiera kompletnych plików ponownie.
- Brak nowych zależności i brak różnic między przeglądarkami.

### Negatywne / koszty

- Zamknięcie karty przerywa pobieranie (Background Fetch by to obszedł, ale tylko w Chromium).
- Plik modelu jest w trakcie pobierania zapisywany drugi raz (segmenty po 8 MB w `model-partials-v1`) i usuwany po ukończeniu: chwilowo podwójne miejsce na dysku zamiast podwójnej pamięci RAM.
- Po pobraniu inferencja nadal działa w workerze widoku, więc wagi wczytują się z cache drugi raz.

### Neutralne

- Store i worker pobierania żyją tylko w karcie; po przeładowaniu stan wraca z `check-cache`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Background Fetch API | Tylko Chromium, brak iOS; Transformers.js nie zna listy plików z góry. |
| Service Worker pobierający pliki | SW bywa ubijany po ~30 s bez zdarzeń; dubluje logikę Transformers.js. |
| Własny fetch wszystkich plików z `Range` | Trzeba utrzymywać listy plików każdego modelu i wariantu `dtype`; za duży koszt na teraz. |
| Singleton workera wewnątrz każdej kompozycji | Stan nadal rozproszony po trzech miejscach; brak wspólnych przycisków. |

## Powiązane

- Issues: #432
- Zasady pracy agentów: [`AGENTS.md`](../../AGENTS.md)
