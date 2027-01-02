# Architecture Decision Records (ADR)

Katalog decyzji architektonicznych projektu **Ordynariat App**. Każda decyzja, która
zmienia sposób łączenia komponentów, kontrakty między modułami, wybór technologii lub
sposób wdrożenia, **musi** mieć tutaj swój plik.

## Po co to jest

Repozytorium będzie rozwijane przez wiele osób (i agentów AI) w różnym czasie.
Bez zapisanego uzasadnienia kolejna osoba „poprawi" decyzję, nie wiedząc, jakie
ograniczenia ją wymusiły — i wprowadzi regresję, której nikt nie zauważy.

ADR odpowiada na trzy pytania: **co postanowiliśmy**, **dlaczego** i **co odrzuciliśmy**.
Nie odpowiada na pytanie „jak to zaimplementować" — od tego są issues i dokumentacja.

## Zasady

1. **Jeden ADR = jedna decyzja.** Jeśli w jednym dokumencie są dwie niezależne decyzje, to są to dwa ADR-y.
2. **Numeracja ciągła**, czterocyfrowa: `0001`, `0002`, ... Numerów nie zwalnia się po odrzuceniu.
3. **ADR zatwierdzonego nie edytuje się.** Zmiana decyzji = nowy ADR + status `Zastąpiony przez ADR-XXXX` w starym.
4. **ADR powstaje PRZED kodem**, nie po. Wyjątek: ADR opisujący stan zastany (jak `0002`) — wtedy w statusie wpisz datę i `Zatwierdzony`.
5. **Każdy ADR musi mieć sekcję „Rozważone alternatywy".** ADR bez odrzuconych opcji to nie ADR, tylko notatka.
6. **Kto pisze kod, ten pisze ADR** — nie ma osobnej roli „architekta".
7. Nowy ADR zgłasza się w tym samym Pull Requeście co implementacja, ale jako **osobny commit** (`docs(adr): ...`).

## Kiedy ADR jest obowiązkowy

- Wybór lub zmiana biblioteki/frameworku/usługi (nawet „drobnej" — np. biblioteki do dat).
- Zmiana modelu danych, nazw kolekcji, kształtu API.
- Zmiana sposobu uwierzytelniania, autoryzacji, przechowywania sekretów.
- Zmiana struktury katalogów, podziału na paczki, sposobu budowania.
- Zmiana strategii testowania, wdrożenia, backupu.
- Wszelkie odstępstwo od ustaleń z tego katalogu (świadomy dług techniczny).

## Kiedy ADR nie jest potrzebny

- Poprawka błędu, która nie zmienia kontraktów.
- Refaktoryzacja wewnątrz jednego pliku bez zmiany API.
- Dodanie testu, poprawa literówki, aktualizacja treści (pieśni, modlitwy).
- Zmiana stylów wizualnych w ramach istniejącego motywu (od tego jest `packages/ui`).

## Indeks

> **Zweryfikowano z kodem:** 2026-12-14 (audyt [#474](https://github.com/pasjonatprogramowania/ordynariat-app/issues/474)).
> **Aktualny stan każdego ADR-a (0001–0083) i odnotowane rozbieżności:** [`docs/architecture/adr-current-state.md`](../architecture/adr-current-state.md).

| Nr | Tytuł | Status | Data |
| --- | --- | --- | --- |
| [0000](0000-szablon.md) | Szablon ADR | — | — |
| [0001](0001-monorepo-npm-workspaces.md) | Monorepo na npm workspaces | Zatwierdzony | 2026-10-11 |
| [0002](0002-backend-pocketbase.md) | PocketBase jako backend i baza danych | Zatwierdzony | 2026-10-11 |
| [0003](0003-auth-email-otp.md) | Logowanie kodem jednorazowym (OTP) na e-mail, bez haseł | Zatwierdzony | 2026-10-11 |
| [0004](0004-ui-framework-vuetify.md) | Vuetify jako biblioteka komponentów UI | Zastąpiony przez ADR-0015 | 2026-10-11 |
| [0005](0005-pwa-offline-first.md) | PWA offline-first ze strategią stale-while-revalidate | Zatwierdzony | 2026-10-11 |
| [0006](0006-strategia-testow.md) | Piramida testów i narzędzia | Zatwierdzony | 2026-10-11 |
| [0007](0007-routing-history-mode.md) | Routing w trybie history (nie hash) i dwa frontendy | Zatwierdzony | 2026-10-11 |
| [0008](0008-wielojezycznosc.md) | Wielojęzyczność: tylko polski w v1, i18n przygotowane | Zatwierdzony | 2026-10-11 |
| [0009](0009-cicd-github-actions.md) | CI/CD na GitHub Actions i wdrożenie przez Docker Compose | Zatwierdzony | 2026-10-11 |
| [0010](0010-lokalizacja-bezpieczenstwo-danych.md) | Przechowywanie danych, backupy i RODO | Zatwierdzony | 2026-10-11 |
| [0011](0011-pocketbase-0-40-ustalenia.md) | Ustalenia implementacyjne PocketBase 0.40.5 (korekta ADR-0002/0003/0009) | Zatwierdzony | 2026-10-11 |
| [0012](0012-powiadomienia-push.md) | Powiadomienia push o zmianie planu pielgrzymki | Zatwierdzony | 2026-10-22 |
| [0013](0013-dostawca-kafelkow-mapy.md) | Dostawca kafelków mapy i renderowanie mapy | Zatwierdzony | 2026-10-22 |
| [0014](0014-kontrakt-warstwy-danych.md) | Kontrakt warstwy danych (`packages/shared` + `packages/api-client`) | Zatwierdzony | 2026-10-22 |
| [0015](0015-quasar-zamiast-vuetify.md) | Quasar zamiast Vuetify jako warstwa UI | Zatwierdzony | 2026-10-22 |
| [0016](0016-lokalne-fonty-i-ikony.md) | Lokalne hostowanie fontów i ikon (bez Google Fonts) | Zatwierdzony | 2026-10-25 |
| [0017](0017-kolejka-offline-natywny-indexeddb.md) | Kolejka zapisów offline na natywnym IndexedDB | Zatwierdzony | 2026-10-25 |
| [0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md) | Proweniencja treści śpiewnika i modlitw | Zastąpiony przez ADR-0086 | 2026-10-25 |
| [0019](0019-srodowisko-staging.md) | Środowisko staging na tym samym serwerze co produkcja | Zatwierdzony | 2026-10-25 |
| [0020](0020-vite-8-vue-devtools-mcp.md) | Vite 8 i Vue DevTools MCP w środowisku developerskim | Zatwierdzony | 2026-10-31 |
| [0021](0021-pwa-auto-update.md) | Automatyczna aktualizacja PWA w tle | Zatwierdzony | 2026-10-31 |
| [0022](0022-zbiorczy-import-tresci-paginacja-youtube.md) | Zbiorczy import treści, paginacja i link do YouTube | Zatwierdzony | 2026-11-01 |
| [0023](0023-jakosc-tresci-kategorie-wyszukiwanie.md) | Jakość treści, kategorie i wyszukiwanie bez diakrytyków | Zatwierdzony | 2026-11-01 |
| [0024](0024-anonimowy-feedback-i-zgloszenia.md) | Anonimowy feedback i zgłoszenia treści | Zastąpiony przez ADR-0025 | 2026-11-02 |
| [0025](0025-feedback-wymaga-logowania.md) | Ankieta opinii wymaga logowania, rekord pozostaje anonimowy | Zatwierdzony | 2026-11-02 |
| [0026](0026-przydzial-kont-do-pielgrzymki.md) | Przypisanie konta do jednej pielgrzymki i superadministrator | Zatwierdzony | 2026-11-03 |
| [0027](0027-publiczny-spiewnik-i-modlitwy.md) | Publiczny dostęp do śpiewnika i modlitw | Zatwierdzony | 2026-11-03 |
| [0028](0028-kontakty-i-dokumenty-pielgrzymki.md) | Kontakty i dokumenty per pielgrzymka, tworzenie dla wielu pielgrzymek | Zatwierdzony | 2026-11-03 |
| [0029](0029-demo-pielgrzym-wszystkie-pielgrzymki.md) | Konto demo pielgrzyma widzi wszystkie opublikowane pielgrzymki | Zatwierdzony | 2026-11-03 |
| [0030](0030-hardening-bezpieczenstwa-api.md) | Hardening bezpieczeństwa API po audycie | Zatwierdzony | 2026-11-05 |
| [0031](0031-nawigacja-natywne-aplikacje-map.md) | Cel przycisku „Nawiguj" — natywne aplikacje map | Zatwierdzony | 2026-11-06 |
| [0032](0032-cordova-android.md) | Aplikacja Android przez Cordova | Zastąpiony przez ADR-0087 | 2026-11-06 |
| [0033](0033-android-audit.md) | Audyt zgodności wersji Android (Cordova) — bramka jakości i zakres napraw | Zastąpiony przez ADR-0087 | 2026-11-06 |
| [0034](0034-wielourzadzeniowa-edycja-admina.md) | Wiele urządzeń i współbieżna edycja w panelu organizatora | Zatwierdzony | 2026-11-06 |
| [0035](0035-audyt-bezpieczenstwa.md) | Audyt bezpieczeństwa przed produkcją — bramka i zakres napraw | Zatwierdzony | 2026-11-06 |
| [0036](0036-gotowosc-produkcyjna.md) | Gotowość produkcyjna — funkcjonalność i operacje | Zatwierdzony | 2026-11-06 |
| [0037](0037-rozszerzenie-modelu-map.md) | Trasy mapy i wycofanie `map_points.distance_km` | Zatwierdzony | 2026-11-07 |
| [0038](0038-zalaczniki-file-upload.md) | Załączniki jako pliki PocketBase (file picker w panelu) | Zatwierdzony | 2026-11-07 |
| [0039](0039-macierz-wsparcia-przegladarek.md) | Macierz wsparcia przeglądarek (floor Quasara 2.35.2) | Zatwierdzony | 2026-11-07 |
| [0040](0040-push-fcm-cordova.md) | Push natywny w APK Cordova przez FCM | Odrzucony | 2026-11-08 |
| [0041](0041-opiekun-grupy-jako-relacja.md) | Opiekun grupy jako relacja do uczestnika | Zatwierdzony | 2026-11-08 |
| [0042](0042-rola-opiekuna-grupy.md) | Rola opiekuna grupy (read-only + aktualności) | Zatwierdzony | 2026-11-08 |
| [0043](0043-latka-brotli-w-obrazie-nginx.md) | Łatka bezpieczeństwa `brotli-libs` w obrazie nginx | Zatwierdzony | 2026-11-09 |
| [0044](0044-funkcja-uczestnika-i-opiekun-grupy.md) | Funkcja uczestnika i opiekun grupy jako rola konta | Zatwierdzony | 2026-11-09 |
| [0045](0045-wylaczenie-bramki-rodo-w-ci.md) | Wyłączenie bramki RODO z GitHub Actions | Zatwierdzony | 2026-11-09 |
| [0046](0046-panel-uzytkownicy-personel.md) | Panel Użytkownicy: personel, filtr funkcji i widoczność e-maili | Zatwierdzony | 2026-11-09 |
| [0047](0047-konta-demo-w-produkcji.md) | Konta demo w produkcji i w wydaniu publicznym | Zastąpiony przez ADR-0088 | 2026-11-11 |
| [0048](0048-czat-pielgrzymki.md) | Czat pielgrzymki (pokoje, realtime, załączniki, ankiety, reakcje) | Zatwierdzony | 2026-11-12 |
| [0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md) | Panel komunikacji organizatora oraz rozszerzenia czatu pielgrzymów | Zatwierdzony | 2026-11-12 |
| [0050](0050-webchat-legacy.md) | Webchat jako funkcja legacy — zamrożony i możliwy do usunięcia | Zastąpiony przez ADR-0051 | 2026-11-14 |
| [0051](0051-czat-funkcja-testowa.md) | Czat pielgrzymki pozostaje funkcją testową (bez statusu legacy) | Zatwierdzony | 2026-11-15 |
| [0052](0052-obecnosc-qr-token-kolekcja.md) | Token kodu QR obecności w osobnej kolekcji (czytany tylko przez sztab) | Zatwierdzony | 2026-11-16 |
| [0053](0053-opiekun-dopisuje-do-grupy.md) | Opiekun grupy dopisuje osoby do swojej grupy z czatu | Zatwierdzony | 2026-11-16 |
| [0054](0054-obecnosc-qr-kropka-i-kamera.md) | Kod QR obecności („.”) oraz uprawnienie `camera=(self)` | Zatwierdzony | 2026-11-27 |
| [0055](0055-foldery-i-kolory-czatow-per-uzytkownik.md) | Foldery i kolory pokojów czatu per użytkownik oraz edycja przypięć | Zatwierdzony | 2026-11-27 |
| [0056](0056-limity-otp-i-czas-oczekiwania.md) | Limity OTP (progi) i komunikaty z czasem oczekiwania | Zatwierdzony | 2026-12-03 |
| [0057](0057-progresywne-renderowanie-list-admina-vueuse.md) | Progresywne renderowanie list panelu organizatora z `@vueuse/core` | Zatwierdzony | 2026-12-03 |
| [0058](0058-latka-cross-spawn-w-obrazie-node.md) | Łatka `cross-spawn` w obrazie node (etap budowania) | Zatwierdzony | 2026-12-03 |
| [0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md) | Lokalne tłumaczenie dokumentów i zdjęć w przeglądarce (ONNX OCR + MT offline) | Zastąpiony przez ADR-0105 | 2026-12-03 |
| [0060](0060-szyfrowanie-e2e-czatu.md) | Szyfrowanie end-to-end wiadomości czatu (WebCrypto, klucz pokoju, odzysk frazą) | Zatwierdzony | 2026-12-04 |
| [0061](0061-weryfikator-tlumaczen-maly-model.md) | Opcjonalny weryfikator tłumaczeń — mały model językowy ONNX w przeglądarce | Zastąpiony przez ADR-0105 | 2026-12-04 |
| [0062](0062-szyfrowanie-zalacznikow-czatu.md) | Szyfrowanie end-to-end załączników czatu (strumieniowe AES-GCM, klucz pliku w treści wiadomości) | Zatwierdzony | 2026-12-04 |
| [0063](0063-czat-nagrobek-wyszukiwanie-wzmianki-push.md) | Czat E2E: usuwanie jako nagrobek, wyszukiwanie lokalne, grupy wzmianek i push z zaszyfrowanym podglądem | Zatwierdzony | 2026-12-05 |
| [0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) | Asystent AI: model lokalny w przeglądarce, OpenRouter, wyszukiwanie DuckDuckGo i lokalny RAG | Zastąpiony przez ADR-0105 | 2026-12-05 |
| [0065](0065-obraz-budowania-node-24-lts.md) | Obraz budowania web/admin na `node:24-alpine` (LTS) | Zatwierdzony | 2026-12-07 |
| [0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md) | vue-llm ponad Quasarem w komunikacji z modelami językowymi (wyjątek od ADR-0015) | Zastąpiony przez ADR-0105 | 2026-12-05 |
| [0067](0067-quasar-2-36.md) | Aktualizacja Quasar z 2.35.x do 2.36.0 | Zatwierdzony | 2026-12-05 |
| [0068](0068-dysk-linki-per-grupa.md) | Dysk: linki do zasobów zewnętrznych per grupa (kolekcja `drive_links`, reguły z aliasem uczestnika) i jedno kopiowanie w aplikacji | Zatwierdzony | 2026-12-05 |
| [0069](0069-nagrania-format-media-worker-cache-offline.md) | Nagrania: format AAC m4a, konwersja w `media-worker` i cache offline | Zatwierdzony | 2026-12-05 |
| [0070](0070-tlumaczenie-mszy-na-zywo-offline.md) | Tłumaczenie mszy na żywo: VAD + Whisper + m2m100 w przeglądarce, offline | Zastąpiony przez ADR-0105 | 2026-12-07 |
| [0071](0071-rag-v1-indeks-pelnotekstowy.md) | RAG v1 — indeks pełnotekstowy Orama bez embeddingów | Zatwierdzony | 2026-12-06 |
| [0072](0072-opiekun-odczyt-kontaktow-pielgrzymki.md) | Opiekun grupy czyta książkę kontaktów pielgrzymki | Zatwierdzony | 2026-12-09 |
| [0073](0073-pobieranie-modeli-offline-w-tle.md) | Pobieranie modeli offline w tle: worker w store, Zatrzymaj / Wznów / Przerwij | Zatwierdzony | 2026-12-08 |
| [0074](0074-ukrywanie-i-kolejnosc-zakladek-menu.md) | Menu szuflady — ukrywanie i kolejność zakładek | Zatwierdzony | 2026-12-08 |
| [0075](0075-dolny-pasek-kolejnosc-i-limit-7.md) | Dolny pasek: kolejność przeciąganiem, limit 7 i przewijanie paska | Zatwierdzony | 2026-12-08 |
| [0076](0076-uprawnienia-claude-code-zamrozone.md) | Uprawnienia Claude Code w `.claude/settings.json` zamrożone przez właściciela; agenci ich nie zmieniają | Zastąpiony przez ADR-0089 | 2026-12-09 |
| [0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md) | Narzędzia asystenta na urządzeniu (punkty, plan, zakładki) i karty wyników | Zastąpiony przez ADR-0105 | 2026-12-08 |
| [0078](0078-wybor-silnika-llm-w-przegladarce.md) | Wybór silnika LLM w przeglądarce — kryteria, stan oceny i warunki zmiany | Zastąpiony przez ADR-0105 | 2026-12-08 |
| [0079](0079-zapis-offline-bez-panelu.md) | Zapis offline bez panelu „Zapisane offline”: automatyczny zapis pieśni i modlitw, sync tła | Zatwierdzony | 2026-12-08 |
| [0080](0080-cloudflare-workers-ai-provider.md) | Opcjonalny provider Cloudflare Workers AI (proxy serwerowe, klucz tylko po stronie serwera) | Zastąpiony przez ADR-0125 | 2026-12-13 |
| [0081](0081-historia-rozmow-asystenta.md) | Historia rozmów asystenta w urządzeniu (archiwum do 20 rozmów na tryb) | Zastąpiony przez ADR-0105 | 2026-12-11 |
| [0082](0082-lustro-modeli-i-wybor-zrodla.md) | Własne lustro modeli i automatyczny wybór źródła pobierania | Zatwierdzony | 2026-12-11 |
| [0083](0083-wieksze-modele-onnx-i-macierz-wsparcia.md) | Większe modele ONNX (Duży i Duży+), macierz wsparcia i fallback OOM | Zastąpiony przez ADR-0105 | 2026-12-13 |
| [0084](0084-stylizacja-ui-paleta-i-quasar-surfaces.md) | Stylizacja UI — paleta kolorów, miękka geometria i `quasar-surfaces.css` | Zatwierdzony | 2026-12-14 |
| [0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md) | Brak samoobsługowej edycji danych i usuwania konta oraz lekka retencja eventowa | Zatwierdzony | 2026-12-14 |
| [0086](0086-proweniencja-formularzy-panelu-i-pola-licencji.md) | Spójna bramka proweniencji i pola licencyjne treści (`songs` i `prayers`) | Zatwierdzony | 2026-12-14 |
| [0087](0087-wycofanie-toru-cordova-android-legacy.md) | Wycofanie i zamrożenie toru Android/Cordova (`[LEGACY]`) | Zastąpiony przez ADR-0112 | 2026-12-14 |
| [0088](0088-blokada-kont-demo-na-produkcji.md) | Blokada logowania demo na produkcji i w wydaniach produkcyjnych | Zatwierdzony | 2026-12-14 |
| [0089](0089-uprawnienia-claude-code-bez-sekcji-allow.md) | Uprawnienia Claude Code w `.claude/settings.json` bez sekcji `allow` | Zatwierdzony | 2026-12-14 |
| [0090](0090-usuniecie-zapisane-offline-i-funkcje-aplikacji-dla-personelu.md) | Usunięcie zakładki „Zapisane offline” w całym systemie i dostęp personelu do funkcji aplikacji | Zatwierdzony | 2026-12-14 |
| [0091](0091-maly-qwen-tylko-webgpu-f16.md) | Mały Qwen asystenta tylko na WebGPU z shader-f16 (zmienia wiersz `small` ADR-0083) | Zastąpiony przez ADR-0105 | 2026-12-14 |
| [0092](0092-usuniecie-kolekcji-rodo.md) | Usunięcie kolekcji RODO bez celu (`data_requests`, `deletion_tokens`, `retention_reports`, `consent_ip_hash`) | Zatwierdzony | 2026-12-14 |
| [0093](0093-flagi-funkcji-per-grupa.md) | Flagi funkcji aplikacji per grupa (wyłączanie zakładek) | Zatwierdzony | 2026-12-14 |
| [0094](0094-budzet-initial-js-275-kb.md) | Budżet initial JS 275 kB gzip (zmienia ADR-0005 pkt 7) | Zatwierdzony | 2026-12-15 |
| [0095](0095-egzekwowanie-flag-funkcji-grupy-w-api.md) | Egzekwowanie flag funkcji grupy w API (hooki zamiast reguł kolekcji) | Proponowany | 2026-12-15 |
| [0096](0096-asystent-pogoda-trasa-geokodowanie.md) | Asystent: pogoda, trasa i geokodowanie przez zewnętrzne usługi | Zastąpiony przez ADR-0105 | 2026-12-15 |
| [0097](0097-kod-logowania-generowany-przez-personel.md) | Kod logowania generowany przez personel | Zatwierdzony | 2026-12-15 |
| [0098](0098-lustro-modeli-r2-i-fallback-workers-ai.md) | Lustro modeli na Cloudflare R2 i fallback inferencji Workers AI | Zatwierdzony | 2026-12-15 |
| [0099](0099-tryb-rozmowy-stt-w-chmurze.md) | Tryb rozmowy na żywo ze STT w chmurze (Cloudflare Whisper) | Zastąpiony przez ADR-0105 | 2026-12-15 |
| [0100](0100-zakres-budzetow-bramki-lighthouse.md) | Zakres budżetów bramki Lighthouse: fonty, obrazy i panel admina | Zatwierdzony | 2026-12-15 |
| [0101](0101-usuniecie-rejestru-zgod.md) | Usunięcie rejestru zgód i minimalne pokazywanie zgód (wariant A) | Proponowany | 2026-12-17 |
| [0102](0102-zdjecie-w-planie.md) | Zdjęcie wydarzenia w planie pielgrzymki | Proponowany | 2026-12-17 |
| [0103](0103-leniwe-renderowanie-listy-tresci.md) | Leniwe renderowanie list treści w aplikacji pielgrzyma | Proponowany | 2026-12-17 |
| [0104](0104-dostep-grup-do-danych.md) | Dostęp grup do danych (dyski, nagrania, czaty, aktualności, plan) | Proponowany | 2026-12-17 |
| [0105](0105-transmisja-tlumaczenia-mszy.md) | Transmisja tłumaczenia mszy (jeden nadawca → wielu słuchaczy) i usunięcie tłumacza dokumentów oraz asystenta AI | Proponowany | 2026-12-17 |
| [0106](0106-zrodlo-modeli-nadawcy.md) | Źródło modeli nadawcy — nasze lustro (serwer/R2) z zapasem Hugging Face | Proponowany | 2026-12-18 |
| [0107](0107-tryb-glosu-zywego-tlumacza.md) | Tryb głosu żywego tłumacza w nadawcy (mikrofon bez STT/MT/TTS) | Proponowany | 2026-12-18 |
| [0108](0108-metoda-doboru-ustawien-transmisji.md) | Metoda doboru ustawień transmisji tłumaczenia mszy (eliminacja etapami, front Pareto) | Proponowany | 2026-12-18 |
| [0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md) | Aplikacja nadawcy jako osobny podprojekt Tauri 2 z dwoma trybami dystrybucji i wydaniami po każdym merge | Proponowany | 2026-12-20 |
| [0110](0110-providerzy-google-cloud-i-gemini-api.md) | Providerzy Google Cloud (STT/TTS) i Gemini API (STT/MT/TTS) w nadawcy | Proponowany | 2026-12-20 |
| [0111](0111-testy-obciazeniowe-k6-i-bramki-sla.md) | Testy obciążeniowe k6 i bramki SLA | Proponowany | 2026-12-20 |
| [0112](0112-usuniecie-toru-cordova-i-odtwarzanie-mszy-w-tle-pwa.md) | Usunięcie toru Android/Cordova i odtwarzanie mszy w tle (PWA i przeglądarka) | Zatwierdzony | 2026-12-21 |
| [0113](0113-animacje-motion-v-prefers-reduced-motion.md) | Animacje interfejsu z motion-v i respektowanie prefers-reduced-motion | Proponowany | 2026-12-21 |
| [0114](0114-parowanie-odbiornika-mszy-kodem-qr.md) | Parowanie odbiornika mszy z aplikacją nadawcy kodem QR | Proponowany | 2026-12-21 |
| [0115](0115-transport-nadawcy-mszy-https.md) | Transport nadawcy mszy: HTTPS do dedykowanego hosta ingest z TLS na Caddy | Proponowany | 2026-12-21 |
| [0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md) | Lokalne silniki STT/MT/TTS nadawcy (sidecary, modele i weryfikacja GPU) | Proponowany | 2026-12-21 |
| [0117](0117-wylaczanie-czatu-dla-calej-pielgrzymki.md) | Wyłączanie czatu dla całej pielgrzymki | Proponowany | 2026-12-22 |
| [0118](0118-auto-aktualizacja-aplikacji-nadawcy.md) | Auto-aktualizacja aplikacji nadawcy bez podpisu systemowego | Proponowany | 2026-12-22 |
| [0119](0119-dostawca-poczty-otp.md) | Dostawca poczty dla kodów OTP: SadaSend do testów, Brevo na produkcji | Proponowany | 2026-12-22 |
| [0120](0120-odzysk-kluczy-e2e-i-parowanie-qr.md) | Odzysk kluczy E2E (cztery warstwy) i parowanie urządzeń kodem QR | Proponowany | 2026-12-22 |
| [0121](0121-rownolegly-potok-tlumaczenia-nadawcy.md) | Równoległy potok tłumaczenia nadawcy | Proponowany | 2026-12-22 |
| [0122](0122-modele-gemini-w-presecie-nadawcy.md) | Modele Gemini w presecie nadawcy | Proponowany | 2026-12-22 |
| [0123](0123-strumieniowe-stt-gemini-live.md) | Strumieniowe rozpoznawanie mowy Gemini Live | Proponowany | 2026-12-22 |
| [0124](0124-tlumaczenie-mowa-na-mowe-gemini.md) | Eksperymentalne tłumaczenie mowa na mowę (Gemini Live Translate) | Proponowany | 2026-12-22 |
| [0125](0125-usuniecie-pozostalosci-modeli-w-przegladarce.md) | Usunięcie pozostałości po modelach w przeglądarce | Proponowany | 2026-12-23 |
| [0126](0126-testy-wlasnosci-fast-check.md) | Testy własności z fast-check | Zatwierdzony | 2026-12-23 |
| [0127](0127-strumieniowa-synteza-mowy-gemini.md) | Strumieniowa synteza mowy Gemini | Zatwierdzony | 2026-12-24 |
| [0128](0128-mowa-na-mowe-przez-openrouter.md) | Mowa na mowę jako podstawa tłumaczenia mszy, OpenRouter jako domyślny dostawca | Zatwierdzony | 2026-12-24 |
| [0129](0129-gpt-realtime-mini-przez-openrouter.md) | GPT-Realtime 2.1 mini przez OpenRouter jako tryb mowa na mowę | Proponowany | 2026-12-24 |
| [0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md) | Tryb lokalny z trzech modeli, z filtrem szumu i słowniczkiem | Proponowany | 2026-12-25 |
| [0131](0131-dzwiek-24-khz-do-sluchacza.md) | Dźwięk 24 kHz do słuchacza | Proponowany | 2026-12-25 |
| [0132](0132-nadrabianie-opoznienia-szybszym-mowieniem.md) | Nadrabianie opóźnienia szybszym mówieniem | Zatwierdzony | 2026-12-25 |
| [0133](0133-dopisywanie-dalszego-ciagu-zdania.md) | Lokalny tłumacz dopisuje dalszy ciąg przerwanego zdania | Zatwierdzony | 2026-12-25 |
| [0134](0134-tryb-lokalny-bez-karty-graficznej.md) | Tryb lokalny bez karty graficznej i na małej karcie | Zatwierdzony | 2026-12-25 |
| [0135](0135-start-strumienia-od-pelnej-ramki.md) | Strumień dla słuchacza zaczyna się od pełnej ramki, z zapasem 5 s | Zatwierdzony | 2026-12-25 |
| [0136](0136-rozpoznawanie-z-poprzednim-fragmentem.md) | Whisper słyszy fragment razem z poprzednim | Zatwierdzony | 2026-12-25 |
| [0137](0137-oficjalne-teksty-stalych-czesci-mszy.md) | Oficjalne polskie teksty stałych części mszy | Zatwierdzony | 2026-12-26 |
| [0138](0138-domieszka-oryginalu-po-filtrze-szumu.md) | Domieszka oryginału po filtrze szumu | Zatwierdzony | 2026-12-26 |
| [0139](0139-tor-trzech-modeli-przez-openrouter.md) | Ten sam tor trzech modeli przez OpenRouter | Zatwierdzony | 2026-12-26 |
| [0140](0140-nadawca-na-macos.md) | Nadawca na macOS z własnym silnikiem rozpoznawania mowy | Zatwierdzony | 2026-12-26 |
| [0141](0141-slowa-ustanowienia-zawsze-oficjalne.md) | Słowa ustanowienia zawsze oficjalnym tekstem | Zatwierdzony | 2026-12-26 |
| [0142](0142-wiekszy-tlumacz-na-karcie.md) | Większy tłumacz Hy-MT3 7B na karcie graficznej | Proponowany | 2026-12-26 |
| [0143](0143-narzedzia-bezpieczenstwa.md) | Narzędzia bezpieczeństwa: Semgrep i Trivy w CI, bez Falco i Wazuh na serwerze | Zatwierdzony | 2026-12-26 |
| [0144](0144-tunel-krotkie-porcje-hls.md) | Tryb Tunel nadaje krótkie, zamknięte porcje (HLS) | Proponowany | 2026-12-26 |
| [0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md) | Język każdego zdania i cichy mikrofon w trybie lokalnym | Proponowany | 2026-12-26 |
| [0146](0146-dziennik-sesji-i-zrodlo-z-pliku.md) | Dziennik sesji, podgląd kroków i źródło z pliku lub linku | Proponowany | 2026-12-26 |
| [0147](0147-usuniecie-katalogu-src-cordova.md) | Usunięcie katalogu `src-cordova` i budowania aplikacji Android | Zatwierdzony | 2026-12-26 |
| [0148](0148-usuniecie-prototypu-pielgrzym-vue.md) | Usunięcie prototypu `legacy/pielgrzym-vue` | Zatwierdzony | 2026-12-26 |
| [0149](0149-modlitwa-mimo-przeslyszen.md) | Modlitwa trwa mimo przesłyszeń | Proponowany | 2026-12-27 |
| [0150](0150-polski-glos-lokalny.md) | Polski głos w trybie lokalnym | Proponowany | 2026-12-27 |
| [0151](0151-czekanie-na-start-tunelu.md) | Odtwarzacz czeka, aż świeży tunel zacznie odpowiadać | Proponowany | 2026-12-27 |
| [0152](0152-rozwiazania-lokalne-w-trybie-online.md) | Rozwiązania lokalne przeniesione do trybu online | Proponowany | 2026-12-28 |
| [0153](0153-pelne-teksty-mszy-i-modlitw-w-tabelach.md) | Pełne teksty stałe mszy i modlitw w tabelach nadawcy | Proponowany | 2026-12-28 |
| [0154](0154-lzejsze-modele-i-zasoby-religijne.md) | Kandydaci do rozbudowy: lżejsze modele i zasoby religijne | Proponowany | 2026-12-29 |
| [0155](0155-limit-wieku-zdania.md) | Limit wieku zdania w potoku tłumaczenia | Proponowany | 2026-12-29 |
| [0156](0156-wyrownanie-glosnosci-pomija-rownomierny-szum.md) | Wyrównanie głośności pomija równomierny szum | Proponowany | 2026-12-29 |
| [0157](0157-lzejszy-tlumacz-i-jedno-rozpoznanie-na-procesorze.md) | Lżejszy tłumacz przy braku pamięci i jedno rozpoznanie na procesorze | Proponowany | 2026-12-29 |
| [0158](0158-tlumacz-na-zintegrowanej-grafice.md) | Tłumacz na zintegrowanej grafice AMD i Intel (próba) | Proponowany | 2026-12-29 |
| [0159](0159-chromium-strumien-przez-mediasource.md) | Chromium od 161 dostaje strumień mszy przez MediaSource | Proponowany | 2026-12-30 |
| [0160](0160-cohere-nano-na-procesorze.md) | Cohere Transcribe 2.0 Nano zamiast Whisper small na procesorze | Proponowany | 2026-12-30 |
| [0161](0161-testy-wlasnosci-odtwarzacza-mszy.md) | Testy własności także dla odtwarzacza mszy | Zatwierdzony | 2026-12-30 |
| [0162](0162-dobor-modeli-na-procesorze.md) | Dobór modeli na procesorze według pomiarów, rdzeni i RAM-u | Proponowany | 2026-12-30 |
| [0163](0163-diagnostyka-zasobow-w-programie-nadawcy.md) | Diagnostyka zasobów w programie nadawcy | Proponowany | 2026-12-31 |
| [0164](0164-modele-i-reguly-toru-openrouter.md) | Modele i reguły toru OpenRouter | Zatwierdzony | 2026-12-31 |
| [0165](0165-skladnia-js-dla-safari-15.md) | Składnia aplikacji pielgrzyma zrozumiała dla Safari 15 | Zatwierdzony | 2026-12-31 |
| [0166](0166-aktualizacja-pakietow-w-obrazach.md) | Aktualizacja pakietów systemowych przy budowaniu obrazów | Zatwierdzony | 2027-01-02 |

## Errata: odwołania do zadań (stan na 2026-10-25)

Zatwierdzonych ADR-ów nie edytujemy (zasada 3 powyżej), więc rozjazdy między
odwołaniami w ADR-ach a faktycznym backlogiem zapisujemy tutaj. Errata to
**nawigacja, nie zmiana decyzji** — jeśli wiersz zaczyna interpretować decyzję,
to znak, że potrzebny jest nowy ADR, a nie kolejny wiersz erraty.

| ADR | Miejsce w ADR | Nieaktualne odwołanie | Aktualny stan | Wyjaśnienie |
| --- | --- | --- | --- | --- |
| ADR-0002 | Decyzja pkt 1 (obraz) | `K1` | B-01 | ID `K1` nie istnieje w backlogu; własny obraz Dockera z przypiętą wersją realizuje B-01 (epik E1). |
| ADR-0002 | Decyzja (wersja produkcyjna) | `0.30.x` | B-01 (wersja 0.40.5 wg ADR-0011 § 1) | Pin `0.30.x` był nieaktualny; wiążąca jest wersja 0.40.5 zweryfikowana na kodzie (ADR-0011), a obraz buduje B-01. |
| ADR-0002 pkt 7, ADR-0009 § 3, ADR-0010 § 7 | Backup | `pocketbase backup` (komenda CLI) | D-15, D-17 | PocketBase 0.40.5 nie ma podkomendy `backup` (są tylko `serve` i `superuser`); wiążąca metoda to Backups API + `sqlite3 .backup` + kopia wolumenu (ADR-0011 pkt 3); skrypt backupu realizuje D-15, kwartalny test odtworzenia — D-17. |
| ADR-0010 | Powiązane | `R-01`..`R-12` | R-01..R-14 | Epik E8 ma 14 zadań; brakowało R-13 (procedura reagowania na incydenty) i R-14 (rotacja sekretów). |
| ADR-0010 | Powiązane | `D-0x` (backupy) | D-15, D-16, D-17 | Ogólnik `D-0x` zastąpiony konkretami z epiku E7: D-15 (skrypt backupu), D-16 (szyfrowanie i retencja), D-17 (test odtworzenia). |
| ADR-0010 | § 9 (logi) | maskowanie mylone z R-04 | R-05 | Maskowanie e-maili (`j***@example.com`) i zakaz kodów OTP w logach realizuje R-05; R-04 to prawa osób (dostęp, sprostowanie, eksport, usunięcie konta). |
| ADR-0003 | Konsekwencje: dostarczalność e-maili | `B-0x` (SPF/DKIM/DMARC) | R-10, B-09 | Rekordy SPF/DKIM/DMARC, dostawcę zgodnego z RODO i umowę powierzenia realizuje R-10; szablony i SMTP — B-09. |
| ADR-0009 § 9, ADR-0005 § 7, ADR-0004 | Budżety i procedura odtworzenia | `D-0x` | D-05, D-17 | Budżety wydajnościowe i Lighthouse CI jako bramka to D-05; przetestowana procedura odtworzenia z backupu to D-17. |
| ADR-0007 | Powiązane | `E-01`, `D-0x` | E3-01, D-04 | ID `E-01` nie istnieje; szkielet panelu administratora to E3-01 (epik E3); fallback SPA i HTTPS w Caddy to D-04. |

## Kandydaci na nowe ADR-y

Temat trafia tutaj, gdy zmiana wymaga decyzji **przed kodem** (AGENTS.md § 10.1).
Pozycje nieblokujące to decyzje „przed pierwszym użyciem" — nie mają terminu
i nie wolno ich implementować „przy okazji" (AGENTS.md § 2.1, YAGNI).

| Temat | Dlaczego wymaga decyzji | Zadanie/blokada | Właściciel |
| --- | --- | --- | --- |
| Analityka i telemetria | ADR-0010 zakazuje wywołań do zewnętrznych API bez zgody użytkownika; potrzebna decyzja, czy mierzymy cokolwiek poza lokalnym pomiarem wydajności z P-10 | przed pierwszym użyciem (nie blokuje v1) | właściciel produktu |
| Wersja angielska (EN) | ADR-0008 wybiera tylko polski w v1; włączenie EN wymaga nowej decyzji i przeglądu treści pod kątem RODO | przed pierwszym użyciem (nie blokuje v1) | właściciel produktu |
| Migracja na Postgres/Supabase | `docs/recon/04-backend-eval.md` § 4 opisuje warunki (analityka SQL, współbieżność zapisu, HA) — decyzja przed migracją, nie po | przed pierwszym użyciem (nie blokuje v1) | właściciel produktu |
| Proxy kafelków mapy | Dziś kafelki pobiera przeglądarka użytkownika, co ujawnia jego adres IP dostawcy; ADR-0013 § 9 pkt 3 odrzucił proxy warunkowo — temat wraca, gdy administrator danych zażąda braku ujawniania IP | R-06; przed pierwszym użyciem (nie blokuje v1) | administrator danych |
| CSP bez `unsafe-inline` dla stylów (nonce/hash) | R-06 odnotowuje dług: CSP bez `unsafe-inline` tylko dla skryptów; zaostrzenie dla stylów wymaga decyzji o mechanizmie | R-06; przed pierwszym użyciem (nie blokuje v1) | zespół R-06 |
| Przechowywanie treści jako markdown zamiast HTML | R-07 („Ryzyka"): rich text w bazie to dług (XSS, pokusa `v-html`); zmiana formatu treści wymaga decyzji | R-07; przed pierwszym użyciem (nie blokuje v1) | zespół R-07 |
| Litestream / replikacja ciągła | ADR-0011 pkt 3 wspomina Litestream jako opcję; decyzja wymaga porównania z backupem dwuwariantowym (Backups API + kopia wolumenu) | D-15; przed pierwszym użyciem (nie blokuje v1) | zespół D-15 |
| MFA dla organizatorów | `docs/architecture/rodo.md` § 7.1 wymienia jako dług: przejęcie skrzynki organizatora = dostęp do listy uczestników, a OTP jest jedynym czynnikiem | przed pierwszym użyciem (nie blokuje v1) | właściciel produktu |

> **Zrealizowane poza tabelą:** powiadomienia push (ADR-0012, C-03) — hook `apps/api/hooks/pushNotifications.pb.js`, worker `apps/push-worker` i migracja `1751001000_push_notifications.js` istnieją; temat nie jest kandydatem na nowy ADR. Rozbieżności z audytu #474 zostały domknięte przez ADR-0084..ADR-0089 (#498).

## Utrzymanie aktualności ADR-ów

### Kiedy errata w `adr-current-state.md`, a kiedy nowy ADR

| Sytuacja | Co robisz | Czego NIE robisz |
| --- | --- | --- |
| **Drift faktograficzny** (zmiana wersji paczki, ścieżki pliku, progu liczbowego, nazwy kolumny/kolekcji przy zachowaniu tej samej decyzji) | Aktualizujesz wiersz w [`adr-current-state.md`](../architecture/adr-current-state.md) i datę `Zweryfikowano`, ewentualnie dopisujesz przypis/erratę nawigacyjną. | Nie przepisujesz po cichu treści zatwierdzonego ADR-a. |
| **Zmiana decyzji** (wybór innej technologii, zniesienie lub dodanie ograniczenia bezpieczeństwa, zmiana kontraktu API/reguł) | Tworzysz nowy `docs/adr/NNNN-temat.md` **przed** kodem, oznaczasz stary ADR jako `Zastąpiony przez ADR-NNNN` i aktualizujesz [`adr-current-state.md`](../architecture/adr-current-state.md). | Nie chowasz zmiany decyzji w opisie PR ani w sekcji erraty. |
| **Wycofanie funkcji / toru** | Dodajesz nowy ADR wycofujący (albo oznaczasz w indeksie jako `Odrzucony` / `Zastąpiony przez ADR-NNNN`) oraz wpisujesz stan `Wycofany` w [`adr-current-state.md`](../architecture/adr-current-state.md). | Nie usuwasz pliku ADR-a i nie zostawiasz luki w numeracji. |

### Checklista dla przyszłych PR

1. Sprawdź w [`adr-current-state.md`](../architecture/adr-current-state.md), czy zmieniany moduł ma powiązany ADR.
2. Gdy zmiana wprowadza tylko drift faktograficzny → zaktualizuj wpis w `adr-current-state.md` w tym samym PR.
3. Gdy zmiana odwraca lub modyfikuje decyzję → dodaj osobny commit `docs(adr): ...` z nowym ADR-em przed implementacją.
4. Przed pushem uruchom `node scripts/check-adr-index.mjs`, `npm run docs:check` oraz `npm run format:check`.

## Jak zgłosić nowy ADR w cyklu pracy

1. Sprawdź w indeksie powyżej i w sekcji „Kandydaci", czy decyzja już zapadła
   (np. push: ADR-0012 istnieje — nie pisz drugiego ADR-a o tym samym).
2. Skopiuj `0000-szablon.md` do `docs/adr/NNNN-temat.md` (kolejny wolny numer)
   i uzupełnij **wszystkie** sekcje — zwłaszcza „Rozważone alternatywy"
   (bez niej ADR nie przechodzi kontroli `node scripts/check-adr-index.mjs`).
3. Dodaj wiersz do tabeli „Indeks" powyżej (numer, link, tytuł, status, data
   zgodna z nagłówkiem pliku).
4. Zgłoś ADR-a **w tym samym Pull Requeście co implementacja, ale jako osobny
   commit** `docs(adr): ...` (zasada 7 powyżej) — najpierw commit z ADR-em,
   dopiero potem kod, który go realizuje.
5. Pełny cykl pracy (gałąź → test → commit → PR) opisuje
   [`CONTRIBUTING.md`](../../CONTRIBUTING.md) (procedury z N-02);
   zasady dla agentów AI — `AGENTS.md` § 10.1.

## Jak dodać ADR

```bash
# 1. Skopiuj szablon
cp docs/adr/0000-szablon.md docs/adr/0011-moj-temat.md

# 2. Uzupełnij wszystkie sekcje (bez TBD!)
# 3. Dodaj wiersz do tabeli "Indeks" powyżej
# 4. Sprawdź, czy nie ma już ADR-a o tym samym numerze
ls docs/adr/

# 5. Commit
git add docs/adr/
git commit -m "docs(adr): 0011 moj temat"
```

## Powiązane

- Zasady pracy agentów: [`AGENTS.md`](../../AGENTS.md)
- Zasady pracy ludzi: [`CONTRIBUTING.md`](../../CONTRIBUTING.md)
- Opis architektury: [`docs/architecture/`](../architecture/README.md)
- Aktualny stan ADR-ów w kodzie: [`docs/architecture/adr-current-state.md`](../architecture/adr-current-state.md)
