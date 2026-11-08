# ADR-0040: Push natywny w APK Cordova przez FCM

- **Status:** Proponowany
- **Data:** 2026-11-08
- **Decydenci:** właściciel produktu
- **Dotyczy:** `src-cordova/config.xml`, `src-cordova/package.json`, `apps/web/src/pwa/cordovaPush.ts`, `apps/push-worker` (przyszła wysyłka FCM), `docs/architecture/rodo.md` (wpis wymagany przed produkcją)
- **Realizuje:** [ADR-0032](0032-cordova-android.md) pkt 7 (push natywny jako krok poza ADR-0032)

## Kontekst

Push webowy (VAPID + Service Worker, ADR-0012) nie działa w APK Cordova
z premedytacją: Cordova nie rejestruje service workera (ADR-0032 § 7), więc
`isPushSupported()` zwraca `false`, a sekcja powiadomień w ustawieniach jest
ukryta. Użytkownik testujący „wszędzie" (APK + PWA) nie ma powiadomień w APK.
Jedyny mechanizm push w Android WebView to Firebase Cloud Messaging (FCM) —
wymaga kodu natywnego, projektu Firebase i sekretów poza repozytorium.

Ograniczenia wymuszające decyzję przed kodem (AGENTS.md § 10.1):

1. **Nowa zależność natywna** (plugin Cordova) — odpowiedź na 3 pytania § 7 poniżej.
2. **Nowy sekret i zewnętrzny dostawca.** FCM przenosi treść powiadomienia przez
   serwery Google (szyfrowanie end-to-end z RFC 8291 na FCM nie działa) —
   to szerszy transfer danych niż w ADR-0012 (tam dostawca widział tylko
   metadane). Wymaga wpisu w `rodo.md` i zatwierdzenia administratora danych.
3. **Wysyłka FCM to osobna praca serwera.** Push-worker mówi dziś wyłącznie
   Web Push (RFC 8291); token FCM nie pasuje do kolekcji `push_subscriptions`
   (endpoint/p256dh/auth). Mostek JS odbiera więc token, ale go nie wysyła.

## Decyzja

Przyjmujemy **`@havesource/cordova-plugin-push` 7.0.0 jako jedyny plugin push
w APK**, z cienkim mostkiem JS (`apps/web/src/pwa/cordovaPush.ts`), który po
`deviceready` inicjuje plugin i przekazuje token FCM wołającemu. Token nie jest
zapisywany do `push_subscriptions` do czasu osobnej decyzji o schemacie i wysyłce
FCM w push-workerze.

1. Wersje: plugin 7.0.0 (wymaga cordova-android ≥ 12; mamy 15.1.0, Cordova CLI 13).
2. `SENDER_ID` w `config.xml` i `package.json` to placeholder `FCM_SENDER_ID` —
   prawdziwy numer projektu Firebase wpisuje człowiek przy instalacji.
3. `google-services.json` leży obok `config.xml` lokalnie (sekret, nigdy do
   commita); wpis `resource-file` w `config.xml` jest zakomentowany do czasu
   dostarczenia pliku.
4. Mostek: `setupCordovaPush(callbacks)` na `deviceready` → `init({android, ios})`
   → zdarzenia `registration`/`notification`/`error`. Bez pluginu (przeglądarka,
   PWA) mostek zwraca `false` i nie robi nic.
5. Niniejszy ADR **nie zmienia ADR-0012**: Web Push (VAPID) zostaje jedynym
   mechanizmem w PWA. FCM dotyczy wyłącznie APK, gdzie Web Push jest technicznie
   niemożliwy.

### Zależność `@havesource/cordova-plugin-push` — odpowiedź na trzy pytania AGENTS.md § 7

| Pytanie | Odpowiedź |
| --- | --- |
| Czy da się rozwiązać bez nowej zależności? | Nie. Token FCM, kanały Androida i obsługa w tle wymagają kodu natywnego (Java/Kotlin + Firebase SDK) — z poziomu WebView nie da się tego napisać w < 50 liniach ani wcale. |
| Jaki jest koszt? | MIT, 0 zależności npm, ~4530 pobrań/tydz., 22 wydania, wspierany fork porzuconego `phonegap-plugin-push`. Zero bajtów w bundlu webowym (kod ładuje się tylko w APK z pluginem). Ciężar natywny (Firebase SDK) jest nieunikniony przy każdym FCM. |
| Kto to utrzyma? | Zespół projektu. API (`PushNotification.init` + zdarzenia `registration`/`notification`/`error`) to de facto standard po `phonegap-plugin-push` — wymiana pluginu nie zmienia mostka. Odrzucony wariant modularny (`cordova-plugin-firebasex-messaging` 1.0.4) wymaga łańcucha `core` + `messaging`, ma 9 wydań i mniejszą bazę użytkowników — większa powierzchnia przy tym samym FCM. |

## Konsekwencje

### Pozytywne

- APK dostaje realną ścieżkę do powiadomień o zmianie planu — parzystość z PWA.
- Mostek jest niewidoczny bez pluginu: PWA i przeglądarki zachowują się jak dziś.
- Brak zmian UI, locale i schematu bazy w tym kroku.

### Negatywne / koszty

- **Treść powiadomień przez serwery Google** (brak E2E jak w Web Push) — szerszy transfer poza EOG niż w ADR-0012; wymaga wpisu w `rodo.md` § 9 i zatwierdzenia administratora danych przed produkcją. Bez zatwierdzenia funkcja stays wyłączona (brak sekretów = brak funkcji).
- Nowy sekret (`google-services.json`, klucz serwera FCM w push-workerze) i nowy projekt Firebase do utrzymania.
- Token FCM odebrany przez mostek nie jest nigdzie zapisywany — do czasu wysyłki FCM funkcja jest „martwa" (rejestracja bez doręczenia).
- Monolit `cordova-plugin-firebasex` jest DEPRECATED (wrapper na pluginy modularne dpa99c) — nie wchodzimy w tę ścieżkę.

### Neutralne

- `SENDER_ID`-placeholder nie psuje buildów bez Firebase: plugin instaluje się deklaratywnie, a brak `google-services.json` wychodzi dopiero przy buildzie APK z pushem.
- iOS nas nie dotyczy (budujemy tylko Androida); opcje `ios: {}` w `init` to puste zachowanie domyślne.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| `cordova-plugin-firebasex-messaging` (modularny, 1.0.4) | Nowszy, ale wymaga pluginu `core`, ma 9 wydań i węższą bazę; API `FirebasexMessaging.*` nie jest standardem. Przy tym samym FCM większy łańcuch zależności. |
| `cordova-plugin-firebasex` (monolit) | DEPRECATED — od v20 to wrapper na pluginy modularne; wchodzenie w martwą ścieżkę. |
| Brak pusha w APK (status quo) | Odrzucone przez właściciela: testerzy żądają powiadomień „wszędzie", a sekcja jest ukryta. |
| Własny plugin natywny | Utrzymanie Firebase SDK i kanałów Androida własnym kodem przy zespole webowym — koszt bez zysku wobec gotowego pluginu MIT. |
| OneSignal | Zewnętrzny podmiot z telemetrią — zabroniony przez ADR-0010 tak samo jak w ADR-0012. |
| Zapis tokenu FCM do `push_subscriptions` już teraz | Schemat nie ma pola na token (endpoint/p256dh/auth + unikalny indeks endpointu); wepchnięcie tokenu w `endpoint` łamie kontrakt kolekcji. Wymaga osobnej migracji i decyzji o wysyłce. |

## Powiązane

- [ADR-0012](0012-powiadomienia-push.md) — Web Push w PWA (niezmieniony; FCM tylko dla APK)
- [ADR-0032](0032-cordova-android.md) pkt 7 — push natywny jako krok poza ADR-0032
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — zgody, transfer poza EOG, rejestr czynności
- Dokumentacja: `docs/architecture/rodo.md` § 9 (wpis o FCM wymagany przed produkcją)
- Issues: #301 (push-worker niepublikowany — wysyłka FCM zależy od jego publikacji); proponowany issue: pole na token FCM + wysyłka FCM w workerze (treść w raporcie wykonawczym)
