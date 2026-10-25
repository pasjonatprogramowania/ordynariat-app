# Architektura systemu — Ordynariat App

> Dokument opisuje **jak system jest zbudowany i dlaczego**. Decyzje wraz z odrzuconymi
> alternatywami są w [`docs/adr/`](../adr/README.md). Model danych w
> [`model-danych.md`](model-danych.md). Ten plik nie zastępuje ADR-ów — linkuje do nich.

## 1. Po co istnieje ten system

Ordynariat Polowy organizuje pielgrzymki. Dziś organizacja opiera się na arkuszach,
telefonach i dokumentach papierowych. System ma to zastąpić trzema zdolnościami:

1. **Pielgrzym** dostaje w telefonie plan dnia, modlitwy, śpiewnik z chwytami gitarowymi,
   mapę punktów i możliwość zapisania się na pielgrzymkę — **działające bez zasięgu**.
2. **Organizator** prowadzi listę uczestników, przypisuje ich do grup, publikuje treści
   i widzi stan zapisów — z jednego panelu, bez arkuszy.
3. **System** obsługuje **wiele pielgrzymek równocześnie** w jednej instalacji,
   z rozdzieleniem danych między nimi.

## 2. Widok z lotu ptaka

```
                        Internet
                            │
                    ┌───────▼────────┐
                    │  Caddy (HTTPS) │  reverse proxy + TLS + nagłówki bezpieczeństwa
                    └───┬────────┬───┘
              /         │        │        /admin/*        /api/*
        ┌─────▼──────┐  │  ┌─────▼──────┐  ┌──────▼────────┐
        │  apps/web  │  │  │ apps/admin │  │   apps/api    │
        │ Vue 3 SPA  │  │  │ Vue 3 SPA  │  │  PocketBase   │
        │  (PWA)     │  │  │ (data grid)│  │  (Go, SQLite) │
        └─────┬──────┘  │  └─────┬──────┘  └──────┬────────┘
              │         │        │                 │
              └─────────┴────────┴─────────────────┘
                            │
                  ┌─────────▼──────────┐
                  │  wolumen pb_data   │  SQLite + klucze + logi
                  └─────────┬──────────┘
                            │
                  ┌─────────▼──────────┐
                  │  backup (szyfr.)   │  → magazyn zewnętrzny (UE)
                  └────────────────────┘
                            ▲
                            │ SMTP / API
                  ┌─────────┴──────────┐
                  │ dostawca e-mail    │  kody OTP, powiadomienia
                  └────────────────────┘
```

**Cztery kontenery** na jednym serwerze, jeden plik `docker-compose.yml`
([ADR-0002](../adr/0002-backend-pocketbase.md), [ADR-0009](../adr/0009-cicd-github-actions.md)).

## 3. Komponenty

| Komponent | Katalog | Technologia | Odpowiedzialność |
| --- | --- | --- | --- |
| API + baza | `apps/api` | PocketBase 0.30.x | dane, uwierzytelnianie OTP, reguły dostępu, wysyłka e-maili, migracje |
| Aplikacja pielgrzyma | `apps/web` | Vue 3.5 + Vuetify 4 + PWA | wszystko, co widzi pielgrzym |
| Panel organizatora | `apps/admin` | Vue 3.5 + Vuetify 4 | tabele, edycja, eksport, zarządzanie |
| Reverse proxy | `infra/caddy` | Caddy 2 | TLS, routing, nagłówki, fallback SPA |
| Typy i walidacja | `packages/shared` | TypeScript + zod | kontrakty domenowe, walidacje, mapowania — **bez zależności od Vue** |
| Klient API | `packages/api-client` | TypeScript + SDK PocketBase | jedyne miejsce, które zna transport i endpointy |
| System designu | `packages/ui` | Vuetify 4 + SASS | motyw, tokeny, komponenty wspólne dla obu frontendów |

### Dlaczego dwa osobne frontendy, a nie jeden z routingiem po roli

Patrz [ADR-0007](../adr/0007-routing-history-mode.md). W skrócie: rozmiar bundla
u pielgrzyma, powierzchnia ataku (kod panelu nie trafia do przeglądarki pielgrzyma),
niezależny rytm wdrożeń i niezależny cache PWA. Wspólny jest **cały** kod poza widokami.

## 4. Przepływ żądania (ścieżka krytyczna: start aplikacji)

To najważniejszy przepływ w projekcie — decyduje o odczuciu „działa natychmiast".

```
1. Użytkownik otwiera aplikację (może być offline)
   │
2. Service worker (Workbox) serwuje app shell z cache  ← 0 ms sieci
   │
3. Vue startuje, Pinia odtwarza stan z IndexedDB/localStorage synchronicznie
   │
4. UI renderuje się Z DANYMI Z CACHE  ← pierwszy render, brak ekranu ładowania
   │
5. Równolegle: warstwa danych wysyła żądania odświeżenia do API
   │            (limit 3 s, jeden raz, bez blokowania UI)
   │
6. Odpowiedź przychodzi → store aktualizuje się → UI reaguje reaktywnie
   │
7. Brak odpowiedzi / błąd → UI pokazuje wskaźnik "offline" i znacznik
                            "dane z HH:MM" — NIE ekran błędu
```

Realizacja: [ADR-0005](../adr/0005-pwa-offline-first.md). Wzorzec pochodzi
z działającego prototypu (`legacy/pielgrzym-vue/src/stores/library.js`), gdzie został
sprawdzony w praktyce — przenosimy go, dodając wersjonowanie cache i jawny stan błędu.

## 5. Przepływ uwierzytelniania (OTP)

Pełny kontrakt: [ADR-0003](../adr/0003-auth-email-otp.md). Skrót:

```
Pielgrzym                API (PocketBase)              Dostawca e-mail
    │                          │                              │
    │ POST request-otp         │                              │
    │ { email }                │                              │
    ├─────────────────────────►│                              │
    │                          │ 1. znajdź/utwórz konto       │
    │                          │ 2. wygeneruj kod (6 cyfr)    │
    │                          │ 3. ZAPISZ kod w bazie        │
    │                          │    (ważny 15 min, UTC)       │
    │ 204 (zawsze taka sama)   │ 4. wyślij e-mail asynchronicznie
    │◄─────────────────────────┼─────────────────────────────►│
    │                          │                              │
    │ POST auth-with-otp       │                              │
    │ { email, code }          │                              │
    ├─────────────────────────►│                              │
    │                          │ sprawdź: nie wygasł,         │
    │                          │ nie użyty, próby < 5         │
    │ 200 + token sesji        │                              │
    │◄─────────────────────────┤                              │
    │                          │                              │
    │ token w localStorage, sesja 30 dni                      │
    │ aplicacja działa offline dla zalogowanego użytkownika    │
```

**Niezmienniki, których złamanie jest błędem krytycznym:**

- Brak hasła w systemie i brak jakiejkolwiek ścieżki jego resetowania.
- Odpowiedź na `request-otp` jest identyczna dla istniejącego i nieistniejącego adresu.
- Ponowne żądanie kodu **nie unieważnia** kodu wysłanego wcześniej.
- Awaria SMTP nie kasuje wygenerowanego kodu.
- Wszystkie znaczniki czasu w UTC (`TZ=UTC` w kontenerach).

## 6. Wielodostępność (wiele pielgrzymek)

**Model:** każda kolekcja treści i zapisów ma pole `pilgrimage`. Reguły dostępu
PocketBase filtrują po przynależności użytkownika. Szczegóły: [`model-danych.md`](model-danych.md).

**Trzy poziomy kontekstu:**

| Poziom | Gdzie | Zachowanie |
| --- | --- | --- |
| Kontekst trwały | pole `users.active_pilgrimage` | ostatnio wybrana pielgrzymka — punkt startowy po zalogowaniu |
| Kontekst sesji | store Pinia (`usePilgrimageStore`) | bieżąca pielgrzymka w tej sesji; przełączenie nie wymaga przeładowania |
| Kontekst jawny | segment trasy w panelu admina (`/admin/pielgrzymki/:id/...`) | organizator pracuje na konkretnej pielgrzymce; adres jest jednoznaczny i można go wysłać koledze |

**Wymóg UX (nie tylko techniczny):** kontekst pielgrzymki jest **zawsze widoczny**
w nagłówku obu aplikacji. Ryzyko, którego pilnujemy: organizator edytuje listę
uczestników niewłaściwej pielgrzymki, bo zapomniał, którą wybrał.

## 7. Zasady projektowe (niezmienniki)

| # | Zasada | Uzasadnienie |
| --- | --- | --- |
| 1 | UI nigdy nie czeka na sieć, jeśli dane są w cache | użytkownik w terenie, słaby zasięg |
| 2 | Każde żądanie HTTP ma limit czasu i obsługę błędu | inaczej zawieszony ekran bez informacji |
| 3 | Warstwa danych zwraca jednolity typ wyniku, nie rzuca wyjątków do UI | komponent nie może mieć `try/catch` w każdej linii |
| 4 | Komponent nie zna transportu — tylko repozytorium ze `packages/api-client` | testowalność, wymienialność backendu |
| 5 | Reguły dostępu są testowane **negatywnie** | wyciek danych między pielgrzymkami to najdroższy błąd |
| 6 | Dane osobowe nie opuszczają bazy bez potrzeby; w logach są maskowane | RODO |
| 7 | Offline-first: zapis działa bez sieci i synchronizuje się później | trasa pielgrzymki |
| 8 | Zero zaokrągleń, Poppins, paleta Ordynariatu | tożsamość instytucjonalna |
| 9 | Każda zmiana architektury = ADR przed kodem | kod bez decyzji staje się decyzją domyślną |
| 10 | `legacy/` jest tylko do czytania | migracja przyrostowa, prototyp pozostaje sprawny |

## 8. Środowiska i konfiguracja

| Środowisko | Uruchomienie | Dane | Domena |
| --- | --- | --- | --- |
| `local` | `npm run docker:up` + `npm run dev` | fikcyjne (seed) | `localhost` |
| `staging` | ten sam compose, inne zmienne | kopia zanonimizowana | subdomena stagingowa |
| `production` | `docker compose pull && up -d` z tagiem | rzeczywiste | domena Ordynariatu |

Konfiguracja wyłącznie przez zmienne środowiskowe. Wzór: [`.env.example`](../../.env.example).
**Sekrety nigdy w repo** ([ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md)).

Porty lokalne: `5173` web · `5174` admin · `8090` API · `8080` Caddy.

## 9. Ograniczenia, które świadomie akceptujemy

| Ograniczenie | Dlaczego akceptujemy | Kiedy wracamy do tematu |
| --- | --- | --- |
| SQLite = jeden zapisujący naraz | skala to dziesiątki pielgrzymek i tysiące uczestników; brak ciężkich raportów | gdy potrzebne będą równoległe masowe importy lub analityka SQL |
| Token sesji w `localStorage` | prosty model Bearer, brak zależności od CSRF | gdy pojawi się realne ryzyko XSS (wtedy: cookie `HttpOnly` + CSRF) |
| Brak wersji angielskiej | nie ma odbiorcy tłumaczenia | gdy pojawi się pielgrzymka międzynarodowa |
| Brak procedury odzyskania konta | kod OTP na e-mail jest jedynym kanałem | gdy zgłoszenia „straciłem dostęp do skrzynki" staną się częste |
| Jeden serwer, brak redundancji | koszt nieuzasadniony skalą | gdy niedostępność systemu w trakcie pielgrzymki będzie krytyczna |
| Powiadomienia push tylko częściowo (iOS) | ograniczenie platformy | gdy Apple zmieni politykę |

## 10. Słownik pojęć

| Pojęcie | Znaczenie w tym projekcie |
| --- | --- |
| **Pielgrzymka** (`pilgrimage`) | jedna edycja wydarzenia, np. „Pielgrzymka Wojskowa 2026" — jednostka kontekstu |
| **Uczestnik** (`participant`) | rekord zapisu osoby na pielgrzymkę; może istnieć bez konta użytkownika |
| **Użytkownik** (`user`) | konto w systemie, identyfikowane adresem e-mail |
| **Organizator** | użytkownik z rolą `admin` |
| **OTP** | jednorazowy kod z e-maila, 6 cyfr, ważny 15 minut |
| **App shell** | minimalny zestaw plików potrzebny do uruchomienia SPA bez sieci |
| **SWR** | stale-while-revalidate — pokaż z cache, odśwież w tle |
| **Kontekst pielgrzymki** | aktualnie wybrana pielgrzymka, na której operuje użytkownik |

## 11. Powiązane dokumenty

| Dokument | Zawartość |
| --- | --- |
| [`docs/adr/`](../adr/README.md) | decyzje architektoniczne wraz z odrzuconymi alternatywami |
| [`model-danych.md`](model-danych.md) | kolekcje, pola, relacje, reguły dostępu |
| [`rodo.md`](rodo.md) | **Dokument obowiązkowy** — aktualizowany w tym samym PR-ze co model danych; rejestr czynności przetwarzania i analiza ryzyka |
| [`operacje.md`](operacje.md) | wdrożenie, backup, rollback, monitoring |
| [`poczta.md`](poczta.md) | decyzja o dostawcy e-mail, SPF/DKIM/DMARC, szablon OTP — **BLOKADA PRODUKCJI** do czasu podpisania umowy (R-10) |
| [`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md) | protokół testu dostarczalności na czterech skrzynkach (R-10) |
| [`incydenty.md`](incydenty.md) | procedura art. 33–34, role, rejestr incydentów i ćwiczeń (R-13) |
| [`incydenty/_szablon-zgloszenia.md`](incydenty/_szablon-zgloszenia.md) | szablon wpisu do rejestru i zgłoszenia naruszenia |
| [`incydenty/_szablon-zawiadomienia-osoby.md`](incydenty/_szablon-zawiadomienia-osoby.md) | szablon zawiadomienia osoby, której dane dotyczą |
| [`incydenty/_szablon-post-mortem.md`](incydenty/_szablon-post-mortem.md) | szablon analizy po incydencie i zadań naprawczych |
| [`sekrety.md`](sekrety.md) | inwentarz, kalendarz i rejestr rotacji sekretów (R-14) |
| [`bezpieczenstwo.md`](bezpieczenstwo.md) | nagłówki bezpieczeństwa, CSP i powierzchnie XSS (R-06, R-07) |
| [`reguly-dostepu.md`](reguly-dostepu.md) | reguły dostępu PocketBase i macierz scenariuszy penetracyjnych (R-11) |
| [`przeglad-regul.md`](przeglad-regul.md) | checklista przeglądu reguł dostępu przed wydaniem (R-11) |
| [`podatnosci.md`](podatnosci.md) | progi naprawy, rejestr wyjątków i proces skanowania podatności (R-12) |
| [`wydajnosc.md`](wydajnosc.md) | budżety startu, chunki, cache Workboxa i pomiar pierwszego renderu |
| [`docs/backlog/`](../backlog/README.md) | zadania do wykonania |
| [`AGENTS.md`](../../AGENTS.md) | zasady pracy agentów i ludzi |