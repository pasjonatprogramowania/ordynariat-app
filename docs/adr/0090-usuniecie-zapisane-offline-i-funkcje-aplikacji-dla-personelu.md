# ADR-0090: Usunięcie zakładki „Zapisane offline” w całym systemie i dostęp personelu do funkcji aplikacji

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0079](0079-zapis-offline-bez-panelu.md), `apps/admin`, `apps/web`

## Kontekst

Po decyzji [ADR-0079](0079-zapis-offline-bez-panelu.md) z aplikacji pielgrzyma (`apps/web`) usunięto panel „Zapisane offline”, ponieważ treści pielgrzymki, pieśni i modlitwy buforują się automatycznie, gdy użytkownik korzysta z aplikacji lub nie ma dostępu do internetu.

Mimo to w panelu organizatora (`apps/admin`) pozostały dwie luki względem założeń produktowych:
1. W menu bocznym i trasach panelu (`/funkcje/zapisane-offline`) nadal widniała pozycja „Zapisane offline”.
2. Sekcja „Funkcje aplikacji” (`Msza na żywo`, `Tłumacz offline`, `Asystent`) prowadziła wyłącznie do statycznego widoku opisowego (`DeviceFeatureView.vue`), przez co `admin` i `opiekun` nie mogli z poziomu panelu uruchomić i używać tych funkcji tak samo jak zwykły użytkownik.

## Decyzja

1. **Całkowite usunięcie zakładki „Zapisane offline” (rozszerzenie ADR-0079):**
   - Zakładka „Zapisane offline” zostaje usunięta **wszędzie** — również z panelu organizatora (`apps/admin/src/App.vue`, trasy `admin-feature-zapisane-offline`, `DeviceFeatureView.vue` oraz kluczy tłumaczeń).
   - Zapis i kopia zapasowa treści offline działają wyłącznie automatycznie w tle oraz przy otwieraniu treści (Cache Storage API, IndexedDB, migawka `ordynariat:offline:v1` z ADR-0079), gdy połączenie z internetem jest niedostępne — bez dedykowanej zakładki zarządzającej.

2. **Pełny dostęp personelu (`admin` i `opiekun`) do funkcji aplikacji (`Msza na żywo`, `Tłumacz offline`, `Asystent`):**
   - Administrator (`admin`) oraz opiekun grupy (`opiekun`) mają z panelu organizatora bezpośredni, roboczy dostęp do **Mszy na żywo** (`/msza`), **Tłumacza offline** (`/tlumacz`) i **Asystenta** (`/asystent`) na identycznych zasadach jak użytkownik pielgrzyma (w tym korzystanie z proxy Cloudflare AI i wyszukiwania asystenta).
   - Ze względu na izolację aplikacji (`apps/admin` nie importuje modułów `apps/web` i nie duplikuje ciężkich workerów ONNX/WASM/AudioWorklet), przejście realizuje **jednym kliknięciem** przekazanie sesji i aktywnego kontekstu pielgrzymki do przestrzeni nazw `web` (`handoffToWeb`), otwierając docelową funkcję w aplikacji pielgrzyma, bez konieczności ponownego logowania.
   - Z szuflady nawigacyjnej aplikacji pielgrzyma (`NavDrawer.vue`) personel (`admin` lub `opiekun`) może jednym kliknięciem wrócić do panelu organizatora (`Panel organizatora` z `handoffToAdmin`). Konto demo administratora (`DEMO_ADMIN_EMAIL`) nie jest zawracane z tras `/msza`, `/tlumacz`, `/asystent`.

## Konsekwencje

### Pozytywne

- Spójność w obu aplikacjach: nigdzie nie pojawia się nieaktualna zakładka „Zapisane offline”.
- Organizator i opiekun mogą korzystać z Mszy na żywo, Tłumacza offline i Asystenta dokładnie tak jak pielgrzym (z aktywną sesją i wybraną pielgrzymką).
- Brak duplikacji workerów ONNX/WASM i brak wzrostu rozmiaru bundla panelu organizatora (`apps/admin`).

### Negatywne / koszty

- Wyjście do funkcji aplikacji oznacza przełączenie ze strefy `/admin/` na trasę aplikacji głównej (`/msza`, `/tlumacz`, `/asystent`) i powrót przyciskiem w menu bocznym (zamiast renderowania wewnątrz layoutu `/admin/`).

### Neutralne

- Zasada izolacji kodu między `apps/admin` a `apps/web` oraz reguły przechowywania kluczy sesji w osobnych przestrzeniach nazw `ordynariat:admin:*` i `ordynariat:web:*` pozostają zachowane.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zduplikowanie lub osadzenie widoków `LiveMassView`, `TranslatorView`, `AssistantView` bezpośrednio w `apps/admin` | Wymagałoby przenoszenia lub współdzielenia workerów AudioWorklet, Transformers.js, Orama RAG, baz wiedzy i konfiguracji CSP między dwiema aplikacjami SPA, zwiększając rozmiar bundla i złożoność utrzymania |
| Pozostawienie statycznego ekranu opisowego w panelu | Uniemożliwiało organizatorom i opiekunom faktyczne korzystanie z Mszy na żywo, Tłumacza offline i Asystenta |
| Przywrócenie zakładki „Zapisane offline” jako panelu diagnostycznego | Sprzeczne z ADR-0079 i decyzją właściciela: tryb offline ma działać automatycznie w tle bez osobnej zakładki |

## Powiązane

- ADR: [ADR-0079](0079-zapis-offline-bez-panelu.md), [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md), [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md)
- Dokumentacja: `docs/architecture/adr-current-state.md`
