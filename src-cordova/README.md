# Aplikacja Android (Cordova)

Projekt Cordova pakuje build Vite z `apps/web` w aplikację Android. Decyzja
i ograniczenia: [ADR-0032](../docs/adr/0032-cordova-android.md).

## Wymagania

- JDK 17+ (testowane na JDK 21) — ustaw `JAVA_HOME` na JDK, nie na JRE 8/11.
- Android SDK z Platform 36 i Build-Tools 36.0.0 (Cordova Android 15).
- `ANDROID_HOME` ustawione na katalog SDK.
- Gradle 8.11+ w `PATH` — pierwszy build generuje wrapper projektu.
- Zależności Cordova: `npm install` w tym katalogu.

Sprawdzenie toolchainu:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.10.7-hotspot'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
npm run mobile:requirements
```

## Build

Z katalogu głównego repo:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.10.7-hotspot'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:VITE_PB_URL = 'http://10.0.2.2:8080'   # emulator; telefon: LAN IP lub HTTPS
$env:VITE_PUBLIC_APP_URL = 'https://pielgrzymka.example.org'   # opcjonalnie, patrz niżej
npm run mobile:build
```

`VITE_PB_URL` jest adresem API **widzianym z urządzenia**. Dla emulatora
Android `10.0.2.2` oznacza hosta; dla telefonu użyj adresu LAN komputera albo
publicznego HTTPS. Bez tej zmiennej build kończy się błędem.

`VITE_PUBLIC_APP_URL` to publiczny HTTPS aplikacji. Bez niego PDF-y z
`/documents/...` i linki do pieśni/modlitw nie mają adresu osiągalnego poza
WebView - aplikacja pokazuje wtedy komunikat "tylko w wersji webowej" zamiast
kierować do `http://localhost`. Ustaw go w buildzie, który ma obsługiwać
udostępnianie i otwieranie plików na telefonie.

Build wymaga też dokumentów z `docs/to_display` - brak źródła albo pusty
`www/documents` przerywa build. Świadomy profil bez dokumentów:
`MOBILE_REQUIRE_DOCUMENTS=false`.

Debug APK to wariant dev, więc domyślnie włącza konta demo
(`VITE_DEMO_ACCOUNTS=true`). Przed wydaniem wyłącz je jawnie:
`VITE_DEMO_ACCOUNTS=false`.

## Feed iCal

Link do kalendarza buduje API z `APP_ADDRESS`/`appURL`, więc w APK może wskazać
`http://localhost` albo `10.0.2.2` — adres nieosiągalny z innego urządzenia.
Ustaw jawnie publiczny origin feedu:

```powershell
$env:VITE_PUBLIC_FEED_ORIGIN = 'https://pielgrzymka.example.org'
```

Musi być osiągalny z urządzenia, na którym otworzysz kalendarz. Dla emulatora
w wersji dev dopuszczalne jest `http://10.0.2.2:8080`, build release wymaga
HTTPS. Bez tej zmiennej feed użyje `VITE_PB_URL`, a nie `localhost` z serwera.
Sam artefakt `www` (bez Gradle i Android SDK) zbuduje:

```powershell
$env:VITE_PB_URL = 'http://10.0.2.2:8080'
npm run mobile:artifact
node scripts/check-mobile-artifact.mjs src-cordova/www
```

## CI

- **`android-build`** (każdy PR, blocking): buduje `www` przez
  `npm run mobile:artifact`, sprawdza kompletność, hash, adres
  `10.0.2.2:8080` i brak `localhost:8080` w JS. Nie uruchamia Gradle.
- **`android-emulator`** (nightly/manual, nie blokuje PR): podnosi stos
  Docker z testowym seedem, buduje APK, instaluje go na emulatorze i zbiera
  logcat, screenshot oraz odpowiedź API przez `10.0.2.2:8080`.
- Oba joby nie używają sekretów ani produkcyjnego API. Konflikt portów
  8080/8090/8443/5173/5174 zatrzymuje job przed startem compose
  (`scripts/check-ports.mjs`).

## PocketBase w Dockerze

Aplikacja i wersja webowa mogą działać równocześnie na tym samym stosie:

- web: `http://localhost:8080`,
- Cordova/emulator: `http://10.0.2.2:8080` (to ten sam Caddy).

Strona Cordovy jest serwowana z `http://localhost` (`scheme` w `config.xml`),
bo WebView blokuje żądania HTTP z origin `https://localhost` jako mixed
content. Wariant dev Caddy'ego (`docker-compose.override.yml`) przyjmuje
dowolny nagłówek `Host`, więc `10.0.2.2:8080` nie kończy się odpowiedzią bez
CORS. Na produkcji API musi być HTTPS — wtedy ustaw `scheme=https`.

Wynik:

```
src-cordova/platforms/android/app/build/outputs/apk/debug/app-debug.apk
```

To **debug APK** — nie jest podpisany kluczem release i nie nadaje się do
sklepu. Release wymaga keystore’a poza repozytorium.

APK zawiera też panel organizatora pod `http://localhost/admin/index.html`
(build `apps/admin` z routerem hash). Konto demo organizatora trafia tam
automatycznie po zalogowaniu.

Pełne wczytanie adresu panelu działa dla `/admin/index.html#/...` — router
hash bazuje na ścieżce dokumentu. Adres `/admin/#/...` (katalog bez
`index.html`) nie jest obsługiwany przez asset loader Cordovy i kończy się
błędem; nie używaj go w linkach ani testach na urządzeniu.

## Emulator: mapa i lokalizacja

Kafelki OpenStreetMap i geolokalizacja wymagają działającego DNS w emulatorze.
Gdy mapa jest szara, sprawdź:

```powershell
adb shell ping -c 1 tile.openstreetmap.org
```

Jeśli nazwa się nie rozwiązuje, uruchom emulator z jawnym DNS i (jeśli Wi-Fi
korzysta z netsim) przełącz go na sieć komórkową:

```powershell
emulator -avd Pixel_API36 -dns-server 8.8.8.8,1.1.1.1
adb shell svc wifi disable
```

Lokalizację ustawia się z hosta:

```powershell
adb emu geo fix 21.0122 52.2297   # Warszawa
```

Przy pierwszym wejściu na mapę Android pokazuje pytanie o dostęp do
lokalizacji — wybierz „Dokładna”. Bez tego „Moja lokalizacja” dostaje tylko
przybliżony punkt.

## Pluginy

Zainstalowane:

- `cordova-plugin-geolocation` — „znajdź mnie” na mapie,
- `cordova-plugin-network-information` — stan sieci/offline w
  `useNetworkStatus` (odczyt `connection.type` po `deviceready`),
- `cordova-plugin-inappbrowser` — zewnętrzne linki (YouTube, kalendarz, PDF)
  w systemowej przeglądarce.

Świadomie **nie** dodano:

- push natywny — obecny push jest webowy (VAPID + Service Worker); wersja
  Cordova wymaga FCM/Firebase i `google-services.json`, czyli osobnej decyzji
  i konfiguracji poza repozytorium,
- camera/media/file/battery/vibration/dialogs/screen-orientation — aplikacja
  ich nie używa,
- statusbar/splashscreen — domyślne zasoby Cordova; branding to osobne zadanie.

## Ograniczenia

- Router w buildzie mobilnym działa w trybie hash (`#/plan`), bo aplikacja
  pod `http://localhost` (scheme w `config.xml`) nie ma serwerowego fallbacku
  SPA dla history mode przy reloadzie. Produkcja: `scheme=https`.
- Service Worker PWA nie jest rejestrowany w Cordovie; offline działa przez
  `localStorage` (przypięte pieśni, modlitwy, migawki dokumentów). Build usuwa
  martwe `sw.js` i manifest PWA z `www` (A-12).
- Android WebView nie ma czytnika PDF, więc w APK nie osadzamy dokumentu w
  `<iframe>`. PDF otwiera się w systemowej przeglądarce, ale tylko gdy ma
  publiczny adres (`VITE_PUBLIC_APP_URL` albo pełny HTTPS). Lokalny plik bez
  publicznego originu pokazuje komunikat zamiast pustego ekranu.
- Główny WebView nie ma `DownloadListener` - `<a download>` nie tworzy pliku.
  ICS i CSV idą przez systemowy arkusz udostępniania, a gdy Android go nie
  wspiera, użytkownik dostaje komunikat i wskazanie wersji webowej.
- `usesCleartextTraffic=true` jest ustawione dla lokalnego HTTP. Przed
  wydaniem produkcyjnym API musi być HTTPS, a reguła usunięta.

## Checklista manualna APK (przed release)

Wymagana przed wydaniem; wynik wklej w issue release/A-13. Testuj na
emulatorze albo fizycznym urządzeniu z `VITE_PB_URL` ustawionym jak w buildzie.

| #   | Scenariusz                | Oczekiwany wynik                                                                    | Wynik |
| --- | ------------------------- | ----------------------------------------------------------------------------------- | ----- |
| 1   | Instalacja i start        | APK instaluje się, ekran startowy, brak `FATAL EXCEPTION` w `adb logcat`            | ☐     |
| 2   | Logowanie demo            | kod `12345`, wejście na plan                                                        | ☐     |
| 3   | Dokumenty/PDF             | „Podgląd” albo „Pobierz” otwiera PDF (systemowa przeglądarka), nie pusty ekran      | ☐     |
| 4   | Linki zewnętrzne          | YouTube/regulamin otwiera systemową przeglądarkę, nie WebView w aplikacji           | ☐     |
| 5   | Kalendarz                 | link `webcal:`/ICS otwiera kalendarz albo pobiera plik; brak cichego braku pliku    | ☐     |
| 6   | Offline                   | samolot → zapis/ocena → samolot off → kolejka sama się opróżnia, bez restartu       | ☐     |
| 7   | Offline po zimnym starcie | zabij proces z oczekującym zapisem, uruchom ponownie → request ma sesję             | ☐     |
| 8   | Back                      | sprzętowy Back zamyka dialog/szufladę, nie wychodzi z aplikacji w środku formularza | ☐     |
| 9   | Push                      | sekcja push jest ukryta albo jasno mówi „niedostępne w tej wersji”                  | ☐     |
| 10  | Admin                     | `/admin/index.html` loguje organizatora i nie wylogowuje pielgrzyma                 | ☐     |
| 11  | Reload/deep-link          | `#/plan` przeżywa pełne odświeżenie WebView                                         | ☐     |
| 12  | API z emulatora           | `http://10.0.2.2:8080/api/health` odpowiada `200` z emulatora                       | ☐     |

Dowód do wklejenia:

```text
Data:
APK/commit:
Urządzenie/emulator + Android:
VITE_PB_URL:
Wynik 1–12:
Logcat (fragment bez danych osobowych):
Screenshot:
```
