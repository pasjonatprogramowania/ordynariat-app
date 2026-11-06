# Audyt Android/Cordova — issues do wykonania

> **Status:** szkice gotowe; **NIE utworzono issues na GitHubie**.
> Zgodnie z [AGENTS.md](../../../../AGENTS.md) § 3 każda operacja zapisująca do
> GitHuba wymaga wyraźnej zgody człowieka w tej samej rozmowie. Po akceptacji
> utwórz issues poleceniami z sekcji 6.
>
> **Data audytu:** 2026-11-06
> **Zakres:** wersja Android (Cordova) aplikacji pielgrzyma i panelu organizatora.
> **Decyzje:** [ADR-0033](../../../adr/0033-android-audit.md),
> [ADR-0034](../../../adr/0034-wielourzadzeniowa-edycja-admina.md).
> **Charakter pracy:** read-only — audyt nie zmienił kodu produkcyjnego.

## 1. Po co ten katalog

Wersja Android korzysta z tego samego kodu co PWA, ale działa w Android WebView:
brak service workera, hash router, `http://localhost`, pluginy Cordovy i inne
zasady linków/pobierania. Testy webowe tego nie pokrywają. Ten katalog zawiera
osobne, wykonalne issues, które zamykają różnice między „działa w Chrome” a
„działa w APK”.

Katalog **nie jest** czwartą warstwą backlogu i nie zmienia numeracji
`Z-01..Z-20`. To zestaw issue'ów zebranych z audytu, do utworzenia na GitHubie
po akceptacji.

## 2. Jak czytać priorytety

| Priorytet | Znaczenie | Kiedy zamykać |
| --- | --- | --- |
| **P0** | Blokuje bezpieczne używanie APK w terenie lub grozi utratą danych | przed pierwszym rozdaniem pielgrzymom |
| **P1** | Ważne dla jakości i kompletności, ale nie blokuje podstawowego scenariusza | przed wydaniem release do sklepu |
| **P2** | Porządki, ryzyko latentne, dług techniczny | po P0/P1, może być osobnym sprintem |

## 3. Lista issues

| ID | Tytuł | Priorytet | Rozmiar | Zależy od | Blokuje |
| --- | --- | --- | --- | --- | --- |
| [A-01](A-01-dokumenty-pdf.md) | Dokumenty i PDF w APK | P0 | L | A-03 | bezpieczne korzystanie z dokumentów |
| [A-02](A-02-pobieranie-ics-csv-share.md) | Pobieranie ICS/CSV, udostępnianie i `webcal` | P0 | M | A-03 | kalendarz i eksport |
| [A-03](A-03-inappbrowser-deviceready.md) | Mostek InAppBrowser po `deviceready` i w panelu admina | P0 | M | - | A-01, A-02, A-07 |
| [A-04](A-04-kolejka-offline-siec.md) | Kolejka offline i zdarzenia sieci | P0 | L | - | A-15 |
| [A-05](A-05-sesja-web-admin.md) | Izolacja sesji aplikacji pielgrzyma i panelu admina | P0 | M | - | A-15 |
| [A-06](A-06-otp-demo.md) | Trwałość OTP i flaga kont demo w buildzie | P1 | S | - | wygodne testy demo |
| [A-07](A-07-ical-public-origin.md) | Publiczny origin feedu iCal | P0 | S | A-03 | kalendarz |
| [A-08](A-08-release-https-csp.md) | Wariant release: HTTPS, cleartext, CSP, allow-intent | P1 | L | - | wydanie produkcyjne |
| [A-09](A-09-release-podpis-versioncode-gps.md) | Podpis release, `versionCode`, GPS opcjonalny | P1 | M | A-08 | publikacja w sklepie |
| [A-10](A-10-ui-mobilne.md) | UI mobilne: 44 px, `QPage`, Back, tabele admina | P1 | L | - | komfort pracy na telefonie |
| [A-11](A-11-push.md) | Push w Cordovie: ukrycie martwej sekcji i timeout | P1 | S | - | unikanie mylącego UI |
| [A-12](A-12-build-integrity.md) | Integralność builda mobilnego | P1 | M | A-03 | powtarzalny APK |
| [A-13](A-13-testy-android.md) | Testy Android/WebView w CI | P1 | L | A-12 | regresje |
| [A-14](A-14-sprzatanie.md) | Porządki: plugin sieci, komentarze, admin hash edge-case | P2 | S | - | - |
| [A-15](A-15-wielourzadzeniowa-edycja.md) | Wiele urządzeń i współbieżna edycja admina | P0 | L | A-04, A-05 | bezpieczna praca organizatora |
| [A-16](A-16-gh-actions-port-konflikty.md) | GitHub Actions: port API na Androidzie i brak konfliktów Android↔web | P1 | L | A-12, A-13 | wykrywanie regresji portów i równoległej pracy |

## 4. Kolejność wykonania

```text
1. A-03  (mostek linków — od niego zależą dokumenty, kalendarz, admin)
2. A-01  (PDF i pobieranie dokumentów)
3. A-02  (ICS/CSV/share/webcal)
4. A-07  (publiczny feed iCal)
5. A-04  (kolejka offline i sieć)
6. A-05  (sesja web/admin)
7. A-15  (konflikty wielu urządzeń — po A-04/A-05)
8. A-12  (integralność builda)
9. A-13  (testy Android — domyka regresje)
10. A-16  (CI: port API na Androidzie i brak konfliktów Android↔web)
11. A-08, A-09 (release i sklep)
12. A-06, A-10, A-11, A-14 (reszta)
```

P0 nie oznacza „wszystko naraz”. A-01..A-05 i A-15 są niezależne na poziomie
kodu, ale A-01/A-02/A-07 korzystają z mostka z A-03, więc A-03 idzie pierwsze.

## 5. Czego audyt nie potwierdził runtime

Poniższe wymagają testu na urządzeniu/emulatorze i są opisane w issue jako
„weryfikacja manualna”:

- renderowanie PDF w `<iframe>` i otwieranie lokalnych PDF-ów;
- faktyczne zachowanie `<a download>` i `blob:` w WebView;
- wyścig `deviceready` vs `installCordovaLinkHandler`;
- `navigator.clipboard`/`navigator.share` w WebView;
- zdarzenia `online`/`offline` i `pause`/`resume` na realnym urządzeniu;
- sprzętowy Back przy otwartym dialogu;
- push (`PushManager`/`Notification`) w WebView.

Reszta znalezisk jest potwierdzona statycznie w kodzie lub w źródłach
cordova-android 15.1.0; w issue oznaczono to jako „potwierdzone (kod)”.

## 6. Polecenia tworzenia issues (po zgodzie)

Wymagane: `gh auth status` i uprawnienie do zapisu w
`pasjonatprogramowania/ordynariat-app`. Każde polecenie tworzy jedno issue z
treścią pliku. Nie uruchamiaj ich bez wyraźnej zgody właściciela repo.

```bash
gh issue create --title "fix(android): dokumenty i PDF w APK" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-01-dokumenty-pdf.md \
  --label "android,web,bug,P0"

gh issue create --title "fix(android): pobieranie ICS/CSV, udostępnianie i webcal" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-02-pobieranie-ics-csv-share.md \
  --label "android,web,bug,P0"

gh issue create --title "fix(android): mostek InAppBrowser po deviceready i w adminie" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-03-inappbrowser-deviceready.md \
  --label "android,web,bug,P0"

gh issue create --title "fix(android): kolejka offline i zdarzenia sieci" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-04-kolejka-offline-siec.md \
  --label "android,web,bug,P0"

gh issue create --title "fix(android): izolacja sesji aplikacji i panelu admina" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-05-sesja-web-admin.md \
  --label "android,web,security,P0"

gh issue create --title "fix(android): trwałość OTP i flaga kont demo w buildzie" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-06-otp-demo.md \
  --label "android,web,bug,P1"

gh issue create --title "fix(android): publiczny origin feedu iCal" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-07-ical-public-origin.md \
  --label "android,web,bug,P0"

gh issue create --title "feat(android): wariant release HTTPS, CSP i allow-intent" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-08-release-https-csp.md \
  --label "android,security,infra,P1"

gh issue create --title "feat(android): podpis release, versionCode i GPS opcjonalny" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-09-release-podpis-versioncode-gps.md \
  --label "android,infra,P1"

gh issue create --title "fix(android): UI mobilne 44 px, QPage, Back i tabele admina" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-10-ui-mobilne.md \
  --label "android,ui,P1"

gh issue create --title "fix(android): push w Cordovie — ukrycie martwej sekcji i timeout" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-11-push.md \
  --label "android,web,P1"

gh issue create --title "fix(android): integralność builda mobilnego" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-12-build-integrity.md \
  --label "android,infra,P1"

gh issue create --title "test(android): testy WebView i builda mobilnego" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-13-testy-android.md \
  --label "android,testy,P1"

gh issue create --title "chore(android): porządki po audycie" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-14-sprzatanie.md \
  --label "android,web,P2"

gh issue create --title "test(android): CI port API i brak konfliktów Android↔web" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-16-gh-actions-port-konflikty.md \
  --label "android,infra,testy,P1"

gh issue create --title "fix(admin): współbieżna edycja i wiele urządzeń" \
  --body-file docs/backlog/issues/2026-11-06-android-audit/A-15-wielourzadzeniowa-edycja.md \
  --label "admin,backend,security,P0"
```

Po utworzeniu issues zaktualizuj ten plik: wpisz numery i linki obok ID, a
następnie przenieś szczegóły implementacyjne do odpowiedniego epiku, jeśli
zadanie okaże się większe niż jedno issue.
