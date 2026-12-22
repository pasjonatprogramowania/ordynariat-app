# ADR-0118: Auto-aktualizacja aplikacji nadawcy bez podpisu systemowego

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** agent na zlecenie właściciela, do akceptacji właściciela w PR
- **Zmienia:** [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md) § 6 w części „auto-aktualizacja dopiero po podpisywaniu”; reszta ADR-0109 obowiązuje
- **Dotyczy:** #618, [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md) (alternatywa „Auto-update w MVP”)

## Kontekst

ADR-0109 odłożył auto-aktualizację, bo „bez podpisywania aktualizacje byłyby niebezpieczne”. Właściciel
zdecydował (2026-12-22): wprowadzamy auto-aktualizację, a podpis systemowy (Authenticode, Apple
Developer ID) pomijamy. To dwa różne podpisy. Updater Tauri ma **własny, obowiązkowy** podpis minisign:
aplikacja odrzuca paczkę, której nie podpisano kluczem projektu. Nie wymaga on płatnych certyfikatów.

Wydania są publikowane jako prerelease przy każdym merge, więc adres `releases/latest` ich nie wskazuje.
Wersja w `tauri.conf.json` rośnie świadomie (ADR-0109).

## Decyzja

Przyjmujemy `tauri-plugin-updater` z podpisem minisign i manifestem w GitHub Releases.

1. **Klucze.** Parę kluczy tworzy właściciel. Prywatny: sekrety Actions `TAURI_SIGNING_PRIVATE_KEY`
   i `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Publiczny: zmienna Actions `TAURI_UPDATER_PUBKEY`, wbudowany
   w aplikację przy kompilacji. Żaden klucz nie trafia do repo.
2. **Bez klucza nic się nie zmienia.** Build bez sekretów działa jak dotąd, a updater w takiej aplikacji jest wyłączony.
3. **Manifest.** Stały prerelease o tagu `broadcaster-desktop-updates` zawiera tylko `latest.json`. Adres:
   `https://github.com/pasjonatprogramowania/ordynariat-app/releases/download/broadcaster-desktop-updates/latest.json`.
   Osobny job publikuje go po zbudowaniu wszystkich systemów; nie zastępuje nowszej wersji starszą.
4. **Kiedy aplikacja się aktualizuje.** Tylko gdy manifest ma **wyższą** wersję SemVer. Zwykły merge bez podniesienia
   wersji nie proponuje aktualizacji. Cofanie wersji nie jest oferowane.
5. **Zgoda użytkownika.** Aplikacja sprawdza wersję w tle przy starcie, a instaluje dopiero po potwierdzeniu.
   Podczas transmisji i pobierania modeli instalacja jest zablokowana w Rust, nie tylko w interfejsie.
6. **Zakres paczek.** Windows: NSIS, Linux: AppImage, macOS: `app.tar.gz`. Instalacja z `deb` i MSI aktualizuje się ręcznie.
   Manifest zawiera **tylko** klucze z rodzajem paczki (`windows-x86_64-nsis`, `linux-x86_64-appimage`,
   `darwin-aarch64-app`). Ogólny klucz `windows-x86_64` podałby instalator NSIS także instalacji z MSI.

## Konsekwencje

### Pozytywne

- Organizator dostaje poprawki bez szukania instalatora.
- Podmieniona paczka nie zainstaluje się bez klucza prywatnego.

### Negatywne / koszty

- Pierwsza instalacja nadal pokazuje ostrzeżenie SmartScreen lub Gatekeeper (podpis systemowy poza zakresem).
- Utrata klucza prywatnego oznacza ręczną reinstalację u wszystkich; jego wyciek pozwala podpisać fałszywą aktualizację.
- Wydania sprzed tej zmiany trzeba raz zaktualizować ręcznie.
- Podpis obejmuje paczkę, a nie numer wersji w `latest.json`. Kto może edytować wydania w repo, może podać starą,
  poprawnie podpisaną paczkę jako nowszą. Akceptujemy to ryzyko: taka osoba nie podstawi własnego kodu.

### Neutralne

- Aplikacja przy starcie łączy się z GitHub i ujawnia mu adres IP nadawcy, tak jak przy pobieraniu instalatora.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Updater dopiero po certyfikatach systemowych | Właściciel nie planuje ich teraz; minisign wystarcza do kontroli pochodzenia aktualizacji. |
| Własny serwer aktualizacji | Dodatkowa usługa do utrzymania; Releases już hostuje instalatory. |
| `releases/latest/download/latest.json` | Pomija prerelease, a w tym repo mogą pojawić się wydania innych aplikacji. |
| Aktualizacja bez pytania | Mogłaby przerwać przygotowanie do mszy. |

## Powiązane

- Issues: #618, #583
- Dokumentacja: [`apps/broadcaster-desktop/README.md`](../../apps/broadcaster-desktop/README.md)
- Workflow: `.github/workflows/broadcaster-desktop-release.yml`
