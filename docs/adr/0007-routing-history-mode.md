# ADR-0007: Routing w trybie history (nie hash) i dwa frontendy

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/web`, `apps/admin`, `infra/caddy`, `legacy/pielgrzym-vue`

## Kontekst

Prototyp używa `createWebHashHistory()`, co daje adresy typu `/#/spiewnik/barka`.
Było to sensowne przy hostowaniu statycznym bez konfiguracji serwera (dowolny hosting
plików obsłuży `index.html` bez przepisywania ścieżek). Ma jednak realne koszty:

1. **Linki wyglądają nieprofesjonalnie** i są trudne do przekazania głosowo
   („adres z krzyżykiem i wykrzyknikiem") — a użytkownicy będą je wysyłać sobie SMS-em.
2. **Analityka i udostępnianie** — fragment (`#`) nie jest wysyłany do serwera, więc
   nie da się zrobić przekierowań ani podglądu linków (Open Graph) dla konkretnej pieśni.
3. **Zasady cache i nagłówki** nie mogą się różnić per trasa.
4. **SEO** — choć aplikacja jest za logowaniem, treści publiczne (plan, kontakt,
   informacje o pielgrzymce) powinny być indeksowalne.

Jednocześnie system ma **dwa interfejsy**: dla pielgrzyma i dla administratora.
Właściciel opisał to jako „dwa interfejsy". Trzeba rozstrzygnąć, czy to jedna
aplikacja z routingiem po roli, czy dwie osobne aplikacje.

## Decyzja

**Przyjmujemy routing w trybie history** (`createWebHistory`) w obu aplikacjach
oraz **dwie osobne aplikacje frontendowe**: `apps/web` (pielgrzym) i `apps/admin`
(organizator), serwowane pod różnymi ścieżkami przez ten sam reverse proxy.

Konkretnie:

1. **`apps/web`** → `https://<domena>/` — aplikacja pielgrzyma.
   **`apps/admin`** → `https://<domena>/admin/` — panel organizatora.
2. **`base` w Vite:** `'/' ` dla web, `'/admin/'` dla admin.
   Router odpowiednio: `createWebHistory(import.meta.env.BASE_URL)`.
3. **Caddy** obsługuje fallback SPA dla obu aplikacji:
   ```caddy
   handle /admin/* { root * /srv/admin  try_files {path} /index.html  file_server }
   handle      { root * /srv/web    try_files {path} /index.html  file_server }
   ```
   Ten sam plik konfiguracyjny jest używany w `docker compose` lokalnie i na produkcji.
4. **Rozdzielenie aplikacji, nie tylko tras**, z powodów:
   - **bezpieczeństwo:** kod panelu administracyjnego nie jest wysyłany pielgrzymowi
     (mniejsza powierzchnia ataku, brak możliwości „odkrycia" endpointów z bundla),
   - **wydajność:** pielgrzym nie pobiera `VDataTableServer` ani formularzy admina
     (~150–250 kB mniej),
   - **rytm wdrożeń:** zmiana w panelu nie wymaga ponownego wdrożenia aplikacji mobilnej
     i nie unieważnia cache PWA u pielgrzymów.
5. **Wspólny kod** (typy, klient API, motyw, komponenty bazowe) żyje w `packages/*` —
   nie duplikujemy go. Różni się wyłącznie warstwa widoków i router.
6. **Ochrona ścieżki `/admin/`:** sam brak linku to nie zabezpieczenie. Router `apps/admin`
   ma globalny `beforeEach` sprawdzający token i rolę `admin`; dodatkowo API odrzuca
   żądania nieuprawnione (obrona w głąb). Serwer **nie** ukrywa istnienia `/admin/` —
   nie jest to mechanizm bezpieczeństwa.
7. **Adresy czytelne po polsku**, bez znaków diakrytycznych i bez końcowego slasha:
   `/plan`, `/plan/:id`, `/modlitwy`, `/modlitwy/:id`, `/spiewnik`, `/spiewnik/:slug`,
   `/mapa`, `/mapa/punkty`, `/kontakt`, `/zapis`, `/moje-konto`.
   Aplikacja pielgrzyma: `/` (przekierowanie na `/plan`), `/plan`, `/plan/:slug`,
   `/modlitwy`, `/modlitwy/:slug`, `/spiewnik`, `/spiewnik/:slug`, `/mapa`, `/mapa/punkty`,
   `/kontakt`, `/aktualnosci`, `/aktualnosci/:slug`, `/dokumenty`, `/ustawienia`,
   `/logowanie`, `/logowanie/kod`, `/zapis`, `/moje-konto`, `/:pathMatch(.*)*` (widok 404).

   Panel organizatora: `/admin/`, `/admin/pielgrzymki`, `/admin/pielgrzymki/:id/uczestnicy`,
   `/admin/uczestnicy/:id`, `/admin/grupy`, `/admin/piesni`, `/admin/modlitwy`, `/admin/plan`,
   `/admin/punkty`, `/admin/uzytkownicy`, `/admin/zgody`, `/admin/log-dostepu`, `/admin/statystyki`.

   > **Uwaga:** ten wykaz rozszerza pierwotny zapis ADR-0007 o trasy logowania OTP
   > (`/logowanie`, `/logowanie/kod`), konta (`/moje-konto`), aktualności z identyfikatorem
   > oraz trasy panelu (`/admin/grupy`, `/admin/zgody`, `/admin/log-dostepu`, `/admin/statystyki`).
   > Nie zmienia to decyzji o trybie history ani o podziale na dwie aplikacje — precyzuje tylko wykaz.
   > Dodanie **nowej** trasy nie wymaga ADR-a; wymaga go zmiana modelu routingu
   > (np. przejście na hash albo na segment pielgrzymki w każdej ścieżce).
8. **Kontekst pielgrzymki w adresie:** identyfikator aktywnej pielgrzymki **nie** jest
   segmentem ścieżki (byłby w każdym linku i psuł udostępnianie), lecz parametrem
   zapisywanym w store i `localStorage`. Wyjątek: trasy admina, gdzie jawny
   `/admin/pielgrzymki/:id/...` jest wymagany do pracy na wielu pielgrzymkach.
9. **Nieznana trasa:** dedykowany widok 404 z linkiem do strony głównej — nie cicha
   zmiana adresu na `/` (to maskuje błędy w linkach).
10. **Migracja z prototypu:** hash-router w `legacy/` zostaje; przy przenoszeniu ekranów
    przepisujemy trasy na history i dodajemy **przekierowania ze starych adresów**
    tylko jeśli okaże się, że ktoś ma je zapisane (decyzja w zadaniu `F-02`).

## Konsekwencje

### Pozytywne

- Czyste, udostępnialne adresy; działające podglądy linków i przekierowania.
- Pielgrzym nie pobiera kodu panelu administracyjnego.
- Niezależne wdrożenia i niezależny cache PWA dla obu aplikacji.
- Wspólny motyw i typy bez duplikacji.

### Negatywne / koszty

- **Wymaga konfiguracji serwera** (fallback do `index.html`). Bez tego odświeżenie
  `/spiewnik/barka` daje 404. Mitygacja: konfiguracja Caddy w repo + test E2E,
  który wchodzi bezpośrednio na głęboki adres i odświeża stronę.
- Dwie aplikacje = dwa buildy, dwa dev-servery, dwa zestawy zależności do pilnowania.
  Mitygacja: współdzielone paczki i wspólne wersje w `package.json` w korzeniu.
- Hostowanie pod podścieżką `/admin/` wymaga poprawnego `base` w Vite i w routerze —
  częste źródło błędów z assetami. Mitygacja: test E2E sprawdzający, że assety ładują się
  z `/admin/assets/...`, oraz wpis w `AGENTS.md`.

### Neutralne

- `legacy/pielgrzym-vue` pozostaje na hash-routerze do końca migracji; to nie jest dług,
  tylko izolowany kod.
- Nie używamy subdomen (`admin.domena.pl`) — jeden certyfikat, prostsza konfiguracja
  CORS i cookies, mniej ruchomych części.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Hash routing (jak w prototypie) | Brzydkie adresy, brak przekierowań i podglądów, brak SEO dla treści publicznych. Problemy, które rozwiązuje, znikają, gdy mamy własny reverse proxy. |
| Jedna aplikacja z routingiem zależnym od roli | Pielgrzym pobiera cały kod panelu (rozmiar, powierzchnia ataku), jeden build dla dwóch różnych rytmów wdrożeń, ryzyko wycieku widoków admina przez błąd w guardzie. |
| Panel administracyjny jako oddzielna subdomena | Dodatkowy certyfikat, konfiguracja CORS dla API, dwa razy więcej pracy operacyjnej. Zysk nieuzasadniony. |
| Panel tylko w `/_/` PocketBase | Brak możliwości dopasowania uprawnień (organizator widziałby wszystkie pielgrzymki), brak UX dla nietechnicznego organizatora. |
| Segment pielgrzymki w każdej ścieżce (`/p/:pilgrimageId/plan`) | Każdy udostępniony link wymuszałby konkretną pielgrzymkę i utrudniał pracę osobom zapisanym na kilka. |

## Powiązane

- [ADR-0001](0001-monorepo-npm-workspaces.md) — struktura `apps/*` i `packages/*`
- [ADR-0009](0009-cicd-github-actions.md) — Caddy i wdrożenie
- Issues: `F-02`, `E-01`, `D-0x`
