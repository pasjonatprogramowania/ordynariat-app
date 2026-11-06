# A-06 — Trwałość OTP i flaga kont demo w buildzie

- **Typ:** bug
- **Priorytet:** P1
- **Warstwa:** android, web
- **Zależy od:** -
- **Blokuje:** wygodne testy demo; nie blokuje podstawowego logowania
- **Rozmiar:** S
- **Wymaga ADR:** nie
- **Etykiety:** `android`, `web`, `bug`, `P1`

## Problem

1. Stan oczekującego OTP (`email`, `otpId`, `resendAvailableAt`) jest w
   `sessionStorage`. W Cordovie `sessionStorage` żyje tyle, co proces WebView.
   Gdy użytkownik wyjdzie do aplikacji e-mail, a Android zabije proces, po
   powrocie ekran `#/logowanie/kod` renderuje się bez `otpId`; weryfikacja
   wysyła puste ID, a „Wyślij ponownie” nie ma e-maila.
2. Panel admina trzyma pending OTP tylko w pamięci (`adminSession`), więc
   zwykły reload gubi stan.
3. `scripts/build-mobile.mjs` nie przekazuje `VITE_DEMO_ACCOUNTS`; w trybie
   `production` Vite nie czyta `.env.development.local`. Obecny APK działa
   tylko dlatego, że build wykonano z ręcznym `VITE_DEMO_ACCOUNTS=true`.
   Domyślny `npm run mobile:build` nie ma kont demo.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/stores/session.ts:24-32,46,64` | pending OTP w `sessionStorage` |
| `apps/web/src/views/OtpCodeView.vue` | brak guardu na puste `pendingOtpId` |
| `apps/admin/src/stores/adminSession.ts:46-48` | pending OTP tylko w ref |
| `scripts/build-mobile.mjs:77-99` | brak `VITE_DEMO_ACCOUNTS` w env builda |
| `apps/web/src/stores/session.ts:39-41` | demo wymaga `=== 'true'` |

**Pewność:** potwierdzone (kod + semantyka Vite). Zabicie procesu zależy od
urządzenia.

## Zakres

- [ ] Przenieść pending OTP do `localStorage` z TTL (np. 15 min) i czyścić po
      sukcesie/wygaśnięciu; nie przechowywać samego kodu.
- [ ] Po restarcie na trasie `#/logowanie/kod` przy brakującym `otpId`
      przekierować na `/logowanie` z komunikatem „Kod wygasł, wyślij nowy”.
- [ ] To samo dla panelu admina (wspólny mechanizm albo analogiczny).
- [ ] Dodać `VITE_DEMO_ACCOUNTS` do builda mobilnego tylko dla wariantu dev
      (np. `VITE_DEMO_ACCOUNTS=true` w `mobile:build` lub w `.env.mobile`),
      a w release wymusić `false`/brak.
- [ ] Udokumentować w `src-cordova/README.md`, jak zbudować APK z demo.
- [ ] Nie logować e-maili ani kodów OTP.

## Poza zakresem

- Zmiana długości/ważności kodu OTP.
- Natywny push/OTP.
- Reset hasła (nie istnieje).

## Kryteria akceptacji

- [ ] W APK: wyślij kod, zabij aplikację (lub „Nie zachowuj aktywności”), wróć
      — jest czytelny komunikat i możliwość ponownego wysłania kodu.
- [ ] Po udanym logowaniu pending OTP jest usunięty.
- [ ] Domyślny build dev (z udokumentowanym env) ma konta demo; release ich nie ma.
- [ ] `npm run mobile:build` bez dodatkowych zmiennych albo ma demo zgodnie
      z dokumentacją, albo jasno mówi, że demo jest wyłączone.
- [ ] Test jednostkowy: brak `otpId` → redirect; TTL wygasa; demo env.
- [ ] Bramka jakości zielona.

## Plan testów

1. Emulator: wyślij kod, `adb shell am force-stop`, uruchom ponownie.
2. Emulator: otwórz ekran kodu po wyczyszczeniu `sessionStorage`.
3. Zbuduj APK bez `VITE_DEMO_ACCOUNTS` i sprawdź, że demo nie działa (zgodnie
   z dokumentacją) oraz z flagą — że działa.
4. Sprawdź, że w release flaga jest wyłączona.

## Ryzyka / uwagi

- `localStorage` jest wspólny z innymi danymi; użyć osobnego klucza i TTL.
- Nie przedłużać ważności kodu po stronie klienta — TTL to tylko UX; serwer
  nadal waliduje.
- Demo w release to ryzyko bezpieczeństwa; wymusić brak flagi w release.
