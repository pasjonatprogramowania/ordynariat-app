# A-09 — Podpis release, `versionCode` i GPS opcjonalny

- **Typ:** infra / release
- **Priorytet:** P1
- **Warstwa:** android, infra
- **Zależy od:** A-08
- **Blokuje:** publikację w sklepie i aktualizacje
- **Rozmiar:** M
- **Wymaga ADR:** tak — [ADR-0033](../../../adr/0033-android-audit.md)
- **Etykiety:** `android`, `infra`, `P1`

## Problem

1. `src-cordova/package.json` buduje zawsze `cordova build android --debug`.
   APK jest podpisany automatycznie kluczem debug **tej maszyny**.
2. `config.xml` ma `version="0.1.0"` i `android-versionCode="1"` na stałe.
   Kolejne buildy nie da się zainstalować „na wierzch” (ten sam versionCode),
   a APK z innego komputera ma inny certyfikat.
3. Plugin geolokalizacji deklaruje
   `<uses-feature android:name="android.hardware.location.gps" android:required="true" />`.
   Google Play odfiltruje urządzenia bez GPS, choć „Znajdź mnie” to funkcja
   dodatkowa.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `src-cordova/package.json` | `build:android` z `--debug` |
| `src-cordova/config.xml:4-5` | `version="0.1.0"`, `android-versionCode="1"` |
| `src-cordova/plugins/cordova-plugin-geolocation/plugin.xml:37,45` | `GPS_REQUIRED` default `true` |
| `src-cordova/README.md` | brak polityki wersjonowania |

**Pewność:** potwierdzone (konfiguracja).

## Zakres

- [ ] Dodać krok release: keystore poza repo, `cordova build android --release`
      z `--keystore`, `--storePassword`, `--alias`, `--password` (sekrety z
      env/CI, nigdy w repo).
- [ ] Wyliczać `android-versionCode` przy buildzie (np. z numeru CI/build
      number) i aktualizować `versionName`; nie trzymać stałej 1.
- [ ] Udokumentować proces podpisywania i przechowywania keystore.
- [ ] Dodać `<preference name="GPS_REQUIRED" value="false" />` w `config.xml`.
- [ ] W UI pokazać komunikat, gdy GPS niedostępny, zamiast blokować instalację.
- [ ] Sprawdzić `aapt dump badging` i `apksigner verify`.

## Poza zakresem

- Publikacja w Play (konto, listing, polityka prywatności).
- Automatyczny deploy do sklepu.
- Zmiana pluginu geolokalizacji.

## Kryteria akceptacji

- [ ] Release APK jest podpisany certyfikatem release (nie debug).
- [ ] Dwa kolejne buildy mają rosnący `versionCode` i instalują się na
      urządzeniu z poprzednią wersją bez odinstalowywania.
- [ ] `aapt dump badging` nie pokazuje `android.hardware.location.gps`
      jako wymaganego.
- [ ] Aplikacja działa na urządzeniu bez GPS (mapa bez „Moja lokalizacja”).
- [ ] Sekrety keystore nie są w repo ani w logach.
- [ ] Bramka jakości zielona.

## Plan testów

1. Zbuduj release i sprawdź `apksigner verify --print-certs`.
2. Zainstaluj v1, potem v2 z większym `versionCode` — aktualizacja przechodzi.
3. `aapt dump badging app-release.apk | findstr uses-feature`.
4. Emulator/urządzenie bez GPS: aplikacja startuje, „Moja lokalizacja” pokazuje
   komunikat.
5. Test na urządzeniu z GPS: lokalizacja działa.

## Ryzyka / uwagi

- Utrata keystore = brak możliwości aktualizacji w Play; backup w bezpiecznym
  miejscu.
- `GPS_REQUIRED=false` nie usuwa uprawnień; tylko `uses-feature`.
- Nie commitować keystore ani haseł; użyć CI secrets.
