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

## Profile builda

Build ma dwa jawne profile (A-08, ADR-0033 pkt 6):

| Profil             | Komenda                             | Strona i API                                                   | Przeznaczenie            |
| ------------------ | ----------------------------------- | -------------------------------------------------------------- | ------------------------ |
| **dev** (domyślny) | `npm run mobile:build`              | `scheme=http`, cleartext, `VITE_PB_URL` może być HTTP          | emulator i telefon w LAN |
| **release**        | `npm run mobile:build -- --release` | `scheme=https`, cleartext wyłączony, `VITE_PB_URL` tylko HTTPS | publikacja               |

`--dev` wybiera profil dev jawnie. Profil zmienia `src-cordova/config.xml` tylko
na czas builda (oryginał wraca w `finally`), więc w repozytorium nie ma dwóch
rozjeżdżających się configów.

Z katalogu głównego repo, profil dev:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.10.7-hotspot'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:VITE_PB_URL = 'http://10.0.2.2:8080'   # emulator
npm run mobile:build
```

Release wymaga dodatkowo HTTPS, numeru kompilacji i sekretów keystore'a
(patrz „Podpis release”):

```powershell
$env:VITE_PB_URL = 'https://api.example.org'
$env:MOBILE_VERSION_NAME = '0.2.0'
$env:MOBILE_VERSION_CODE = '102'
npm run mobile:build -- --release
```

`VITE_PB_URL` jest adresem API **widzianym z urządzenia**. Dla emulatora
Android `10.0.2.2` oznacza hosta; dla telefonu użyj adresu LAN komputera albo
publicznego HTTPS. Bez tej zmiennej build kończy się błędem. Release odrzuca
`http://`, brak `MOBILE_VERSION_CODE` i `VITE_DEMO_ACCOUNTS=true`.

Build wymaga też dokumentów z `docs/to_display` — brak źródła albo pusty
`www/documents` przerywa build. Świadomy profil bez dokumentów:
`MOBILE_REQUIRE_DOCUMENTS=false`.

## Wersjonowanie (A-09)

- `versionName` = `MOBILE_VERSION_NAME` albo wersja z `src-cordova/package.json`.
- `versionCode` = `MOBILE_VERSION_CODE` albo `GITHUB_RUN_NUMBER` (CI). W profilu
  release jest wymagany i musi rosnąć przy każdej publikacji; wartość spoza
  zakresu `1..2100000000` przerywa build. Dzięki temu kolejny APK instaluje się
  na poprzednim bez odinstalowywania.
- Wersja dev nie wymaga numeru — Cordova użyje wartości domyślnej.

Aktualizacja: ten sam `id` (`pl.ordynariat.pielgrzym`), ten sam certyfikat i
wyższy `versionCode` pozwalają zainstalować APK na poprzedniej wersji bez
odinstalowywania. Zmiana keystore'a lub `id` wymusza odinstalowanie i traci
dane aplikacji.

## Podpis release (A-09)

Keystore i hasła **nigdy** nie trafiają do repozytorium ani do logów. Klucz
release generujesz raz i przechowujesz poza repo (menedżer sekretów + kopia
offline):

```powershell
keytool -genkeypair -v -keystore "$env:USERPROFILE\keys\ordynariat-release.jks" `
  -alias ordynariat -keyalg RSA -keysize 2048 -validity 10000
```

Build czyta sekrety wyłącznie z env:

```powershell
$env:ANDROID_KEYSTORE_PATH = "$env:USERPROFILE\keys\ordynariat-release.jks"
$env:ANDROID_KEYSTORE_PASSWORD = '<z menedżera sekretów>'
$env:ANDROID_KEY_ALIAS = 'ordynariat'
$env:ANDROID_KEY_PASSWORD = '<z menedżera sekretów>'
```

Skrypt zapisuje tymczasowy `src-cordova/build-release.local.json` (gitignore),
przekazuje go do `cordova build android --release --buildConfig=...` i usuwa po
buildzie — także przy błędzie. Jeśli proces zostanie zabity siłą, usuń ten plik
ręcznie. Hasła nie trafiają do argumentów procesu.
W CI te same wartości ustawiasz jako sekrety repozytorium, a `versionCode`
bierzesz z `GITHUB_RUN_NUMBER`.

Weryfikacja po buildzie (Android SDK Build-Tools):

```powershell
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --print-certs `
  src-cordova\platforms\android\app\build\outputs\apk\release\app-release.apk
& "$env:ANDROID_HOME\build-tools\36.0.0\aapt.exe" dump badging `
  src-cordova\platforms\android\app\build\outputs\apk\release\app-release.apk |
  Select-String 'versionCode|uses-feature'
```

**Utrata keystore'a = brak możliwości aktualizacji w Google Play.** Kopia
zapasowa jest obowiązkowa; nie ma procedury odzyskania.

## GPS opcjonalny (A-09)

`GPS_REQUIRED=false` jest w `src-cordova/package.json` w `cordova.plugins`
(zmienne pluginu Cordova czyta stamtąd, nie z `<preference>`). Dzięki temu
`android.hardware.location.gps` nie jest wymaganiem instalacji, a „Znajdź mnie”
na urządzeniu bez GPS pokazuje komunikat zamiast blokować aplikację.

Zmiana zmiennej pluginu wymaga ponownego zastosowania konfiguracji pluginu
(np. usunięcia i dodania platformy Android). Release build sprawdza gotowy
`AndroidManifest.xml` i przerywa, jeśli GPS jest nadal `required=true`.

## HTTPS, CSP i linki (A-08)

- Release: `scheme=https`, `android:usesCleartextTraffic="false"`, a
  `allow-intent` przepuszcza tylko `tel`, `mailto`, `geo` i `webcal`. Linki
  `http(s)` otwiera InAppBrowser `_system` (A-03), a nie dowolna aplikacja.
- Dev: `scheme=http` i cleartext są potrzebne, bo emulator łączy się z API po
  HTTP.
- Meta CSP powstaje w buildzie Vite (`scripts/csp.mjs`) i jest w HTML aplikacji
  oraz panelu admina. `connect-src` zawiera origin API z `VITE_PB_URL`;
  `script-src` nie ma `unsafe-inline` ani `unsafe-eval`. Wyjątek
  `style-src 'unsafe-inline'` dla Quasara i Leafleta opisuje
  `docs/architecture/bezpieczenstwo.md`.
- CSP nie jest wstrzykiwane w trybie dev, bo Vite używa wtedy inline scriptów,
  `eval` i WebSocketu HMR; politykę weryfikujemy na buildzie.

## PocketBase w Dockerze

Aplikacja i wersja webowa mogą działać równocześnie na tym samym stosie:

- web: `http://localhost:8080`,
- Cordova/emulator: `http://10.0.2.2:8080` (to ten sam Caddy).

Wariant dev Caddy'ego (`docker-compose.override.yml`) przyjmuje dowolny nagłówek
`Host`, więc `10.0.2.2:8080` nie kończy się odpowiedzią bez CORS. W profilu dev
strona Cordovy ma origin `http://localhost`; w release — `https://localhost`.

## Migracja originu `http://localhost` → `https://localhost`

Zmiana `scheme` zmienia origin WebView. `localStorage` i IndexedDB są
przypisane do originu, więc po aktualizacji z dev/preview do release **ginie**:
sesja, ustawienia, przypięte pieśni/modlitwy i kolejka zapisów offline. Nie da
się ich przenieść „w tle”: nowy origin nie ma dostępu do danych starego.

Plan (bez implementacji automatycznej migracji — świadomie poza zakresem A-08):

1. **Preferowana kolejność:** pierwszy publiczny APK wychodzi od razu na
   HTTPS. Wtedy nie ma danych do migracji, bo `http://localhost` nigdy nie
   trafił do pielgrzymów.
2. **Jeśli buildy preview są już u testerów:** przed aktualizacją tester
   opróżnia kolejkę offline (wskaźnik w UI), zapisuje potrzebne dane, a po
   aktualizacji loguje się ponownie OTP i ponownie przypina treści. To
   jednorazowa, jawna instrukcja — nie udajemy migracji.
3. Nie zmieniamy originu w patchu „po cichu”. Zmiana originu to osobne wydanie
   z komunikatem do testerów i testem na kopii danych: start aplikacji,
   logowanie OTP, pusty stan kolejki, mapa i dokumenty.
4. Ewentualna przyszła migracja (eksport/import przez plik lub Share) wymaga
   osobnego issue i nie jest częścią release A-08/A-09.

Wynik (profil zależy od komendy):

```
src-cordova/platforms/android/app/build/outputs/apk/debug/app-debug.apk
src-cordova/platforms/android/app/build/outputs/apk/release/app-release.apk
```

Debug APK nie jest podpisany kluczem release i nie nadaje się do sklepu.
APK zawiera też panel organizatora pod `https://localhost/admin/index.html`
(w release; w dev `http://localhost/admin/index.html`) z routerem hash. Konto
demo organizatora trafia tam automatycznie po zalogowaniu **tylko w profilu
dev**.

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
- `cordova-plugin-network-information` — wiarygodny stan sieci/offline,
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

- Router w buildzie mobilnym działa w trybie hash (`#/plan`), bo `file://`
  nie obsługuje history mode przy reloadzie.
- Service Worker PWA nie jest rejestrowany w Cordovie; offline działa przez
  `localStorage` (przypięte pieśni, modlitwy, migawki dokumentów).
- Podgląd PDF w `<iframe>` może być pusty w WebView Androida — linki
  „Drukuj/Pobierz” otwierają systemową przeglądarkę, która obsługuje PDF.
- `usesCleartextTraffic=true` i `scheme=http` są wyłącznie profilem dev. Release
  wymaga HTTPS API i buduje się bez cleartextu (A-08).
