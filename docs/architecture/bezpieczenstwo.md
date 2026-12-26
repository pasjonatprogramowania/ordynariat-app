# Bezpieczeństwo aplikacji: nagłówki HTTP i powierzchnie XSS

- **Zakres:** nagłówki bezpieczeństwa (`R-06`), wyjątki CSP i ich dług, powierzchnie XSS oraz sposób ich zamknięcia (`R-07`).
- **Źródła decyzji:** [ADR-0009](../adr/0009-cicd-github-actions.md) pkt 6, [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) pkt 8–9, [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) pkt 7, [ADR-0013](../adr/0013-dostawca-kafelkow-mapy.md), [ADR-0015](../adr/0015-quasar-zamiast-vuetify.md), `AGENTS.md` § 5 i § 8.3.
- **Status implementacji:** Caddyfile powstaje w `D-04`, test nagłówków w `R-06`, ochrona XSS w `R-07`. Ten dokument opisuje stan **docelowy**; pozycje oznaczone `[PLANOWANE]` nie istnieją jeszcze w repozytorium.
- **Zasada nadrzędna:** `script-src` nie zawiera `'unsafe-inline'` ani `'unsafe-eval'`. Każde odstępstwo od tego dokumentu wymaga wpisu w tabeli wyjątków, terminu przeglądu i akceptacji człowieka.

---

## 1. Oczekiwane nagłówki

Wartości poniżej są **odwzorowaniem** stałej `EXPECTED_HEADERS` z `[PLANOWANE] tests/e2e/security-headers.spec.ts` (`R-06`). Źródłem prawdy dla testu jest plik testu; ten dokument jest opisem i nie może „poprawiać” testu bez zmiany obu miejsc w tym samym PR-ze. Rozjazd dokumentu i testu jest błędem przeglądu, nie decyzją.

| Nagłówek | Wartość | Zakres | Przed czym chroni | Uzasadnienie |
| --- | --- | --- | --- | --- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org; media-src 'self' blob: https://*.trycloudflare.com; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; worker-src 'self'` | `/`, `/admin/*` (odpowiedzi HTML) | XSS, wstrzyknięcie skryptu z zewnątrz, exfiltracja danych przez `connect-src`/`form-action`, clickjacking, przejęcie `<base>` | Token sesji leży w `localStorage` (`ADR-0003` pkt 10), więc każde wykonanie obcego skryptu oznacza przejęcie konta. CSP jest mitygacją niezależną od poprawności kodu. |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains; preload` | wszystkie trasy HTTPS | SSL stripping, pierwsze żądanie po HTTP, atak na subdomeny | Roczny okres wymusza HTTPS w przeglądarce; `preload` dopiero po potwierdzeniu, że **wszystkie** subdomeny działają po HTTPS (decyzja człowieka przy zgłoszeniu do listy preload). |
| `X-Frame-Options` | `DENY` (poza `/documents/*`: `SAMEORIGIN`) | wszystkie trasy; `/documents/*` to wyjątek | clickjacking w starszych przeglądarkach | Nagłówek historyczny; nowoczesne przeglądarki używają `frame-ancestors 'none'`, ale `DENY` zamyka lukę w starszych. Nie osłabiać do `SAMEORIGIN` poza publicznymi PDF-ami osadzanymi w oknie podglądu aplikacji. |
| `X-Content-Type-Options` | `nosniff` | wszystkie trasy | MIME sniffing (wykonanie pliku jako skryptu wbrew typowi) | Przeglądarka nie zgaduje typu; JSON nie może zostać zinterpretowany jako HTML/JS. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | wszystkie trasy | wyciek pełnego URL-a (z parametrami, tokenami) do podmiotów trzecich | W obrębie origin pełna ścieżka, na zewnątrz tylko origin i tylko po HTTPS. Uzupełnia zakaz linków z danymi w treści e-maila (`ADR-0003` pkt 8). |
| `Permissions-Policy` | `geolocation=(self), camera=(self), microphone=(), payment=()` | wszystkie trasy | niezamierzony dostęp do urządzeń i API przeglądarki | Geolokalizacja jest funkcją mapy (`ADR-0013` § 5), kamera skanera QR obecności (`ADR-0054`) działa wyłącznie w naszym origin; mikrofon (`ADR-0125`) i płatności nie są używane. |
| `X-Robots-Tag` | `noindex` | `/admin/*` | indeksowanie panelu organizatora przez wyszukiwarki | Panel nie ma prawa trafić do wyników wyszukiwania. Nagłówek **nie zastępuje** uwierzytelniania — usuwa tylko przypadkowe indeksowanie. |

Nagłówki `Strict-Transport-Security`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` i `Permissions-Policy` dotyczą **wszystkich** tras (HTML i API). CSP dotyczy odpowiedzi HTML; dla JSON jest nieszkodliwa, ale nie jest mechanizmem ochrony API.

**Android (Cordova, usunięty — [ADR-0147](../adr/0147-usuniecie-katalogu-src-cordova.md)):** WebView ładuje pliki z asset loadera i nie dostaje nagłówków Caddy, dlatego build Vite wstrzykuje do `index.html` meta CSP (`scripts/csp.mjs`, A-08). Polityka jest ta sama poza `connect-src`, który musi jawnie dopuścić origin API z `VITE_PB_URL` (strona w APK ma origin `https://localhost`, a PocketBase stoi pod innym adresem). W trybie dev meta nie powstaje, bo Vite używa inline scriptów, `eval` i WebSocketu HMR.

**Wyjątek `/documents/*`:** publiczne PDF-y są osadzane w iframe okna podglądu aplikacji, dlatego ta jedna ścieżka dostaje `X-Frame-Options: SAMEORIGIN` i `frame-ancestors 'self'`. Nie dotyczy to HTML aplikacji, panelu ani API - tam pozostaje `DENY` / `'none'`.

### 1.1 Dyrektywy CSP po kolei

| Dyrektywa | Wartość | Co dopuszcza i dlaczego |
| --- | --- | --- |
| `default-src` | `'self'` | Domyślny fallback dla dyrektyw bez własnej listy — brak zewnętrznych originów. |
| `script-src` | `'self'` | Tylko skrypty z naszego origin. **Bez** `'unsafe-inline'` i **bez** `'unsafe-eval'`. |
| `style-src` | `'self' 'unsafe-inline'` | Arkusze z bundla oraz style wstrzykiwane w runtime przez Quasar 2 i Leaflet. Wyjątek opisany w § 2. |
| `img-src` | `'self' data: blob:` + kafelki OSM | Ikony/obrazy z bundla, ikony Leaflet (`data:`), obrazy z pamięci (`blob:`) i kafelki mapy. |
| `media-src` | `'self' blob: https://*.trycloudflare.com` | Audio i wideo z naszego origin oraz z obiektów `blob:`. Tunel Cloudflare dopuszczono tylko w tej dyrektywie, dla transmisji mszy w trybie Tunel, bez serwera (§ 2). |
| `font-src` | `'self'` | Poppins jest hostowany w bundlu (`@fontsource/poppins`), nie pobierany z Google Fonts. |
| `connect-src` | `'self'` | API PocketBase i realtime (SSE) idą przez ten sam origin (Caddy). Zero zewnętrznych XHR/WebSocket. |
| `frame-ancestors` | `'none'` (poza `/documents/*`: `'self'`) | Nie wolno osadzać aplikacji w iframe na żadnym originie. Publiczne PDF-y mogą być osadzone tylko przez ten sam origin. |
| `base-uri` | `'self'` | Wstrzyknięty `<base>` nie może zmienić podstawy adresów. |
| `form-action` | `'self'` | Formularz nie może wysłać danych na obcy origin. |
| `object-src` | `'none'` | Brak wtyczek (Flash, PDF viewer) — wektor historyczny, dziś martwy, ale darmowy. |
| `worker-src` | `'self'` | Service Worker i Web Workery wyłącznie z `/sw.js` i chunków z naszego origin. |

**Uwaga o `worker-src`:** jeśli builder zacznie emitować Workera z `blob:`, test CSP padnie. Poprawna reakcja to zmiana konfiguracji builda (plik workera), a nie dopisanie `blob:` do `worker-src`. Wyjątek `blob:` dla workera wymagałby ADR-a (nowy wektor wykonania kodu).

**Uwaga o środowisku deweloperskim:** Vite w trybie `dev` używa inline scripts, `eval` i WebSocketu HMR. CSP weryfikujemy **na buildzie produkcyjnym za Caddy**, nie na `npm run dev`. Test E2E musi uruchamiać zbudowaną aplikację, inaczej mierzy serwer deweloperski, a nie to, co dostaje użytkownik.

---

## 2. Wyjątki i dług techniczny

| Wyjątek | Gdzie | Uzasadnienie | Ryzyko szczątkowe | Termin przeglądu | Właściciel decyzji |
| --- | --- | --- | --- | --- | --- |
| `style-src 'unsafe-inline'` | CSP | Quasar 2 (`ADR-0015`) i Leaflet wstrzykują style w runtime (pozycje, `z-index`, geometria mapy). Bez wyjątku mapa i motyw przestają działać. | Atakujący może wstrzyknąć CSS (np. ukrycie treści, `background: url(...)` jako kanał exfiltracji), ale **nie wykona skryptu**. | 2027-01-31 albo przy najbliższym wydaniu po ADR-ze o nonce/hash — wcześniejsza data | właściciel produktu |
| `img-src data: blob:` | CSP | Ikony Leaflet i podglądy generowane lokalnie; `data:` w `<img>` nie wykonuje skryptu. | Obraz `SVG` w `<img>` nie uruchamia JS; ryzyko ogranicza się do treści wizualnej. | 2027-01-31 | właściciel produktu |
| `img-src https://*.tile.openstreetmap.org` | CSP | Kafelki mapy ([ADR-0013](../adr/0013-dostawca-kafelkow-mapy.md) § 2 i § 8). | Dostawca widzi IP i przybliżony obszar mapy (patrz § 7). | 2027-04-30 albo przy zmianie dostawcy / przekroczeniu progów ADR-0013 § 9 | właściciel produktu |
| `media-src https://*.trycloudflare.com` | CSP (bez PDF-ów i załączników) | Transmisja mszy w trybie Tunel, bez serwera: nadawca wystawia strumień przez Tunel Cloudflare. Adres tunelu jest losowy przy każdym starcie ([ADR-0109](../adr/0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), [ADR-0114](../adr/0114-parowanie-odbiornika-mszy-kodem-qr.md)). | Każdy może założyć taki tunel. Wyjątek obejmuje tylko audio i wideo, nie skrypty, ramki ani `fetch`. Adres może przyjść także w linku `/msza?adres=…`, ale dźwięk rusza dopiero po kliknięciu „Słuchaj”. | 2027-03-31 albo po przejściu na stały adres (named tunnel, ADR-0109) | właściciel produktu |

**Uwaga o zmianie frameworka:** epik E8 `R-06` mówi o Vuetify 4, ale [ADR-0015](../adr/0015-quasar-zamiast-vuetify.md) zastąpił Vuetify Quasarem 2. Mechanizm jest ten sam — Quasar wstrzykuje style w runtime — więc wyjątek `style-src` pozostaje konieczny; nie przenosimy uzasadnienia na nieistniejącą zależność.

**Dług: nonce/hash dla stylów.** Docelowo `style-src` powinno działać bez `'unsafe-inline'`: nonce generowany na serwerze dla `<style>` lub hash dla stylów statycznych. To wymaga zmiany sposobu serwowania HTML (Caddy nie generuje nonce) i nowego ADR-a; nie da się tego zrobić „przy okazji”. Do tego czasu wyjątek jest jawny i przeglądany.

**Nie ma wyjątku dla `script-src`.** Rejestracja Service Workera przez Workbox musi być zewnętrznym plikiem: `injectRegister: 'script'` (albo ręczna rejestracja w `[PLANOWANE] registerServiceWorker.ts`, `P-01`). Opcja `inline` jest zakazana. Jeżeli w `index.html` pojawi się `<script>` bez `src` albo atrybut `on*`, build nie spełnia CSP i test `R-06` musi to wykryć.

**Zasada zamykająca:** lista wyjątków jest zamknięta. Nowy wyjątek = wpis w tej tabeli + termin + akceptacja człowieka + (jeśli dotyczy architektury) ADR. Wyjątek bez terminu jest traktowany jak brak wyjątku.

---

## 3. Panel `/_/`

Panel superusera PocketBase jest **niedostępny publicznie**: Caddy odpowiada `404` dla `/_/` i `/_/*` (realizacja `D-04`, potwierdzenie w `R-06`). `404`, a nie `403`, jest celowe — `403` potwierdza istnienie panelu i zachęca do zgadywania.

Dostęp do panelu wyłącznie tunelem SSH, na potrzeby administracji technicznej. Organizatorzy **nie dostają** konta superusera, bo superuser ignoruje wszystkie reguły dostępu (`ADR-0011` pkt 7). Test `security-headers.spec.ts` musi sprawdzać, że po zmianie CSP panel nadal zwraca `404`.

---

## 4. Powierzchnie XSS i sposób ich zamknięcia

Ochrona jest dwuwarstwowa: (1) dane z API i z pamięci lokalnej są traktowane jako niezaufane, (2) jedynym miejscem, które wolno wstawić HTML do DOM, jest `RichText.vue` na wyniku `sanitizeRichText`.

| Powierzchnia | Źródło danych | Wektor | Sposób zamknięcia | Test |
| --- | --- | --- | --- | --- |
| Popupy mapy (`MapView`, `CoordinatePicker`) | `map_points`, `events` (tytuł, opis, miejsce, czas) | Stored XSS: HTML składany interpolacją i przekazany do `bindPopup` (audyt poz. 15) | Budowa węzła przez `document.createElement` + `textContent`; `bindPopup` przyjmuje `HTMLElement`. Jeżeli HTML jest konieczny — `escapeHtml` na **każdym** polu, bez wyjątków. | `tests/e2e/xss.spec.ts`, `escapeText.spec.ts` |
| Opis pielgrzymki (`pilgrimages.description`, typ `editor`) | panel organizatora (`E3-08`/`E3-09`) | Stored XSS przez rich text | `sanitizeRichText` **przy zapisie** (do bazy trafia wersja oczyszczona) i **przy odczycie** (dane mogły powstać przed walidacją); biała lista tagów i atrybutów. | `tests/unit/xss/sanitize.spec.ts`, `tests/e2e/xss.spec.ts` |
| Treść modlitw (`prayers.body`, typ `editor`) | panel organizatora | Stored XSS przez rich text | Renderowanie jako **tekst** (`textContent`, zachowane podziały linii), bez `v-html`; sanityzacja przy zapisie nadal obowiązuje. | `tests/e2e/xss.spec.ts`, `sanitize.spec.ts` |
| Tytuły, autorzy, `songs.lines` | panel/import (`B-12`) | Wstrzyknięcie w szablonie lub przez `v-html` | Interpolacja Vue (`{{ }}`) escapuje; zakaz `v-html` poza `RichText.vue`; import traktowany jak dane niezaufane. | `npm run lint`, testy jednostkowe |
| `localStorage` — kolejka zapisów | `[PLANOWANE]` `P-04` | Zatrute dane lokalne renderowane jako HTML | Walidacja `zod` przy odczycie, traktowanie jak dane z zewnątrz; render wyłącznie przez interpolację/`textContent`. | testy jednostkowe kolejki |
| `IndexedDB` — szkic formularza | `[PLANOWANE]` `F-10` | Jak wyżej; szkic może pochodzić z innej wersji aplikacji | Walidacja schematu, brak renderowania HTML, czyszczenie po migracji wersji. | testy jednostkowe szkicu |
| Parametry URL i query | router, linki zewnętrzne | Reflected XSS, jeżeli wartość trafi do HTML | Wartości tylko przez wiązania Vue; zakaz składania HTML z `location.*`. | przegląd + `tests/e2e/xss.spec.ts` |

### 4.1 Zasady wiążące

1. **Jeden `RichText.vue`.** Jest jedynym komponentem w repozytorium, który używa `v-html`, i zawsze na wyniku `sanitizeRichText`. Wyjątek ESLint jest lokalny (`eslint-disable-next-line` z komentarzem), nigdy globalny. `vue/no-v-html` = `error` (`R-07`).
2. **`sanitizeRichText(html: string): string`** — biała lista: `p`, `br`, `strong`, `em`, `ul`, `ol`, `li`, `h2`, `h3`, `a`, `blockquote`; `href` tylko `http`/`https`/`mailto`; `target` z wymuszonym `rel="noopener noreferrer"`; usuwane `<script>`, `<style>`, `<iframe>`, wszystkie `on*`, `javascript:` i `data:` w `href`/`src`. Nigdy nie rzuca.
3. **`escapeHtml(text: string): string`** — zamienia `&`, `<`, `>`, `"`, `'` na encje. Używane wszędzie, gdzie HTML jest składany ręcznie; nie zastępuje `textContent`, tylko go uzupełnia.
4. **Sanityzacja podwójna** (zapis i odczyt) jest wymagana, bo baza może zawierać dane sprzed wprowadzenia walidacji (import `B-12`). Do bazy zapisujemy wersję oczyszczoną, żeby nie przechowywać ładunków.
5. **Biblioteka sanityzująca:** `DOMPurify` — dojrzała, utrzymywana, działa w przeglądarce i Node. To zależność bezpieczeństwa; wybór i uzasadnienie (trzy pytania z `AGENTS.md` § 7) opisujemy w PR-ze `R-07`. Własny parser HTML jest zabroniony.
6. **Zero `v-html` na danych z API.** Jeżeli komponent potrzebuje sformatowanej treści, dostaje ją przez `RichText.vue`; nie „tymczasowo” przez `innerHTML`.
7. **Test ładunków jest obowiązkowy** (minimum osiem z `R-07` krok 6) i musi zawierać przypadek pozytywny: poprawna treść (`<strong>`, lista, link z `rel`) **nie** może zostać zniszczona przez zbyt agresywną sanityzację.

---

## 5. Weryfikacja

Jedna komenda na środowisku produkcyjnym (podmień `app.example.com` na właściwą domenę; nie loguj ciasteczek ani tokenów):

```powershell
# PowerShell 7 na Windows
curl.exe -sI https://app.example.com/ | Select-String -Pattern 'content-security-policy|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|permissions-policy'
```

```bash
# bash / CI
curl -sI https://app.example.com/ \
  | grep -Ei 'content-security-policy|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|permissions-policy'
```

Dodatkowo:

```powershell
# Panel organizatora: X-Robots-Tag: noindex
curl.exe -sI https://app.example.com/admin/ | Select-String -Pattern 'x-robots-tag'

# Panel PocketBase: oczekiwane 404, nie 403
curl.exe -s -o NUL -w "%{http_code}`n" https://app.example.com/_/
```

Test automatyczny (`[PLANOWANE]` `R-06`):

```bash
npx playwright test tests/e2e/security-headers.spec.ts
```

Test musi sprawdzać: obecność wszystkich nagłówków na `/` i `/admin/`; HSTS z `max-age` ≥ 31536000 i `includeSubDomains`; brak `unsafe-inline` i `unsafe-eval` w `script-src`; zero komunikatów `Content Security Policy` w konsoli na trasach `/`, `/logowanie`, `/plan`, `/śpiewnik`, `/mapa`, `/admin/uczestnicy`; `404` na `/_/`; ładowanie kafelków OSM **i** odrzucenie każdego innego zewnętrznego originu. Test negatywny: dołożenie `'unsafe-inline'` do `script-src` musi go zaczerwienić (dowód wklejony w PR).

### 5.1 Uwaga weryfikacyjna do `img-src`

`*.tile.openstreetmap.org` w CSP dopuszcza **subdomeny**. `TILE_URL` z [ADR-0013](../adr/0013-dostawca-kafelkow-mapy.md) § 2 to `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, czyli host **bez** subdomeny. Test regresji mapy (`R-06`) musi potwierdzić, że przeglądarka nie blokuje kafelków. Jeżeli blokuje, do dyrektywy dopisujemy `https://tile.openstreetmap.org` — zmiana wymaga jednoczesnej aktualizacji `EXPECTED_HEADERS`, tego dokumentu i przeglądu `R-06`. Nie zmieniamy `TILE_URL` „na subdomenę” bez testu.

---

## 6. Kafelki OpenStreetMap a dane osobowe

Pobranie kafelka ujawnia OpenStreetMap Foundation adres IP użytkownika i przybliżony obszar widzenia mapy. Nie ujawniamy e-maila, imienia ani identyfikatora użytkownika. Decyzja o akceptacji transferu należy do administratora danych (człowieka), nie do agenta AI; szczegóły i progi zmiany dostawcy: [ADR-0013](../adr/0013-dostawca-kafelkow-mapy.md) § 6 i § 9.

Wpis w rejestrze czynności przetwarzania (`rodo.md` § 2 i § 9) jest warunkiem uruchomienia mapy na produkcji (`R-01`, `ADR-0010` pkt 11). Jeżeli administrator zażąda, żeby IP nie opuszczało naszego stosu, wariantem jest proxy kafelków — **wymaga nowego ADR-a** (nowy serwis, ruch i opóźnienie na serwerze 2 vCPU). Do czasu takiej decyzji nie budujemy proxy.

---

## 7. Przegląd

| Co | Kiedy | Kto |
| --- | --- | --- |
| Obecność nagłówków na produkcji (`curl -I`) | każde wydanie produkcyjne | utrzymujący |
| Test `security-headers.spec.ts` | każdy PR zmieniający Caddyfile, `index.html`, CSP lub mapę | CI |
| Terminy wyjątków z § 2 | zgodnie z tabelą, nie później niż w terminie | właściciel produktu |
| Wpis o transferze IP do OSM w `rodo.md` | przed pierwszym uruchomieniem mapy na produkcji | właściciel produktu / `R-01` |

Brak wpisu w rejestrze wyjątków albo brak testu negatywnego = przegląd nie został wykonany, nawet jeśli nagłówki „wyglądają dobrze”.
