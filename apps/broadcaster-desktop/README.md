# Aplikacja nadawcy (desktop)

Okno Tauri 2 do ustawiania transmisji tłumaczenia mszy (ADR-0109, część E zadania #583). Rdzeń potoku jest w `apps/broadcaster`; ta aplikacja jest osobnym podprojektem i uruchamia się niezależnie od serwera.

## Co jest teraz

- okno z ustawieniami: źródło dźwięku (urządzenie wejściowe z listy / plik lub link), tłumaczenie (głos tłumacza / maszynowe lokalne / maszynowe online), dystrybucja (serwer / tunel Cloudflare),
- ustawienia zapisywane w katalogu konfiguracji systemu (`settings.json`), walidowane enumami w Rust,
- motyw jasny i ciemny jak w aplikacji webowej: start z ustawienia systemu, przełącznik „Ciemny motyw” w nagłówku zapamiętuje wybór na tym komputerze,
- tryb Tunel: najwyżej 200 słuchaczy, a potrzebny upload to ok. 80 kb/s na osobę (100 osób = 8 Mb/s, ADR-0144); przy większej liczbie albo słabszym łączu użyj trybu Serwer,
- kod QR parowania odbiornika (ADR-0114, #652): po wpisaniu „Adresu aplikacji pielgrzyma” (`app_url`, tylko `https://`) kod prowadzi do `<app_url>/msza?adres=<adres tunelu>` w trybie Tunel albo `<app_url>/msza?zrodlo=serwer` w trybie Serwer; bez `app_url` tryb Tunel koduje sam adres strumienia, a tryb Serwer nie ma kodu. Kod można powiększyć (skanowanie z odległości), skopiować link i odświeżyć (polecenie Tauri `get_pairing`),
- pole „Adres serwera nadawczego” (`server_url`, `https://`; `http://localhost` tylko do testów) zapisywane w `settings.json` i sprawdzane przy zapisie i starcie trybu Serwer (ADR-0115); token nadawcy nadal jest osobnym sekretem w magazynie systemu,
- pauza tłumaczenia („Wycisz tłumaczenie (pieśń/cisza)”, #670): duży przełącznik widoczny w trybie maszynowym podczas transmisji i skrót klawisza `P` poza polem tekstowym; polecenie Tauri `set_translation_paused`. Fragmenty audio nie idą wtedy do STT/MT/TTS, a strumień dla słuchaczy trwa dalej,
- instalatory dla Windows, Linux i macOS budowane po każdym merge do `master` (workflow `broadcaster-desktop-release.yml`, macOS bez podpisu),
- start/stop silników lokalnych (ADR-0116, ADR-0134): wybór „Maszynowe — lokalne modele” sprawdza wolną pamięć karty graficznej i uruchamia `whisper-server`, `llama-server` i `tts-server`; co się nie mieści, liczy procesor (głos wtedy w procesie nadawcy), a okno mówi o tym przy liście modeli. Karta nie jest konieczna: bez niej potrzeba ok. 3,3 GB wolnej pamięci RAM, a tłumaczy lżejszy model (ADR-0162). Przełącznik „Użyj zintegrowanej grafiki do tłumaczenia (próba)” (domyślnie wyłączony) przenosi samego tłumacza na grafikę AMD albo Intel, gdy nie ma karty NVIDIA (ADR-0158). Wyjście z trybu zatrzymuje procesy. „Rozpocznij transmisję” w tym trybie najpierw podnosi silniki, jeśli nie działają (np. po ponownym otwarciu aplikacji).

## Tryb lokalny na słabym komputerze

1. Ustawienia → „Maszynowe — lokalne modele” → pobrać modele (bez karty ok. 2 GB).
2. Zamknąć przeglądarkę i inne programy; potrzeba ok. 3,3 GB wolnego RAM.
3. Podłączyć zasilacz i wyłączyć usypianie.
4. Kliknąć „Sprawdź ten komputer” (niżej), a dzień wcześniej: źródło „Plik lub link”, nagranie mszy, co najmniej 15 minut; patrzeć, czy opóźnienie rośnie.
5. Gdy rośnie albo przekracza 15 s: tryb online.

### Próba komputera

Przycisk „Sprawdź ten komputer” w sekcji „Modele lokalne” (#971) przepuszcza ok. 60 s francuskiej mowy przez ten sam tor co transmisja, z tymi samymi silnikami, ale nikomu nie wysyła dźwięku. Mowę czyta głos na procesor z własnego tekstu projektu, więc próba nie potrzebuje internetu ani nagrania. Całość trwa ok. 2 minut.

| Wynik      | Kiedy                                                                    | Co zrobić                                                  |
| ---------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Nadąża     | opóźnienie najwyżej 8 s, bez wzrostu, żadne zdanie nie wypadło           | tłumaczyć lokalnie, z podłączonym zasilaczem               |
| Na granicy | opóźnienie ponad 8 s, ale bez wzrostu i bez zgub                         | zamknąć inne programy, podłączyć zasilacz, powtórzyć próbę |
| Nie nadąża | opóźnienie rośnie (o 2 s lub więcej w czasie próby) albo zdania wypadają | tryb online; kosztuje i wysyła dźwięk mszy na zewnątrz     |

- Pierwsza próba rusza sama po pobraniu modeli, jeśli nie trwa transmisja. Można ją przerwać.
- Start transmisji, „Zatrzymaj”, pobieranie modeli i wyjście z trybu lokalnego przerywają próbę. Potem silniki wracają do stanu sprzed niej.
- Wynik z datą zostaje na tym komputerze (`computer-check.json` w danych aplikacji), a pomiary zdań w osobnym dzienniku (`sesje/proby`, wpis `computer_check`). Okno pokazuje wynik także przy starcie transmisji lokalnej. Po zmianie modeli albo podziału pracy między kartę i procesor wynik jest nieaktualny.
- Wynik niczego nie przestawia. Minuta nie pokaże zwolnienia po rozgrzaniu laptopa, dlatego próba 15-minutowym nagraniem nadal ma sens.

## Dźwięk z miksera (USB i jack)

Zalecany sposób: mikser → mała karta dźwiękowa USB (albo mikser z wyjściem USB) → komputer. Złącze USB-C działa tak samo jak USB-A, o ile urządzenie jest kartą dźwiękową.

- **Gniazdo jack w laptopie** to najczęściej gniazdo na słuchawki z mikrofonem. Samo wyjście liniowe miksera może nie być tam widziane, zwłaszcza na MacBooku. Użyj wtedy karty USB.
- **Telefon** podłączony kablem USB-C zwykle nie jest widziany jako mikrofon.
- **Poziom** z wyjścia liniowego bywa za głośny dla wejścia mikrofonowego. Test mikrofonu pokazuje wtedy „Za głośno”: ścisz wyjście miksera.
- **Wybór urządzenia**: okno pokazuje jedną listę wszystkich wejść. Bez wyboru program bierze domyślne wejście systemu. Zdanie „Dźwięk z: …” nad przyciskiem startu mówi, które to urządzenie; sprawdź je przed mszą i zrób test mikrofonu.
- **Inne gniazdo USB**: gdy system zmieni nazwę urządzenia (np. na `Mikrofon (2- USB Audio Device)`), program sam je odnajdzie. Gdy pasuje kilka urządzeń, poprosi o wybór.
- **Kanał**: przy wejściu z kilkoma kanałami program bierze najgłośniejszy, więc kabel symetryczny ani głos w jednym kanale nie ściszają dźwięku. Zmienia kanał dopiero przy przewadze 6 dB. Gdy na jednym kanale są organy, a na drugim głos, wybierz numer kanału z listy „Kanał”; działa to także w trakcie transmisji. Liczba kanałów i użyty kanał są w dzienniku sesji (`input_channel`).
- **Odłączony mikrofon w trakcie mszy**: transmisja trwa, słuchacze słyszą ciszę, a adres się nie zmienia. Podłącz mikrofon z powrotem, program sam go otworzy (próby po 1,5, 2 i 4 s, potem co 5 s). Nigdy nie przełącza się na inny mikrofon. Po 10 minutach bez mikrofonu transmisja kończy się błędem. Dziennik sesji zapisuje `microphone_lost` i `microphone_back`, a `input_overflow` podaje próbki zgubione przez pełny bufor.

## Próba bez mikrofonu i dziennik sesji

Źródło „Plik lub link” (ADR-0146) odtwarza nagranie w oknie i podaje je tłumaczeniu tak jak mikrofon. Link (np. do filmu z YouTube) wymaga programu [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) w systemie; plik z dysku nie wymaga niczego.

„Zużycie zasobów komputera” pokazuje, ile RAM-u, pamięci karty (VRAM) i procesora bierze program, które modele są wczytane i czy liczy je karta, czy procesor (ADR-0163). Odczyt odświeża się co 3 s, tylko przy otwartej sekcji. Modele, które liczy sam program (filtr szumu, głos na procesorze), widać w trakcie transmisji, a ich pamięć jest w wierszu „Program i okno”. Na Macu i na karcie innej niż NVIDIA część liczb znika, bo system ich nie podaje.

„Krok po kroku i dziennik sesji” pokazuje ostatnie fragmenty mowy: co program usłyszał, jak przetłumaczył, ile trwał każdy krok, co czeka w kolejce i co pominął. „Nadane” znaczy, że głos wyszedł z programu; opóźnienie nie obejmuje tunelu ani strony słuchacza. Te same dane zapisują się w trakcie każdej transmisji do pliku w folderze `sesje` w danych aplikacji. Pełną ścieżkę widać w oknie, a przycisk „Otwórz folder” ją otwiera. Zostaje 10 ostatnich sesji. Dziennik zawiera słowa mszy, także imiona z modlitw, więc nie wysyłaj go publicznie.

## Usługi chmurowe (tryb online)

W sekcji „Usługi chmurowe” wybierasz zestaw:

- **Trzy modele (OpenRouter) (zalecane)**: ten sam tor co na komputerze nadawcy, z modelami z internetu (ADR-0164): Cohere rozpoznaje mowę, GPT-6.1 Terra tłumaczy, a MAI-Voice czyta. Stałe części mszy mają oficjalny polski tekst z tabeli. Wystarczy klucz OpenRouter. Godzina ciągłej mowy kosztuje około 1,10 USD, więc okno pyta o zgodę przed startem. Gdy model zawiedzie, zdanie od razu przejmuje model zapasowy.
- **Mowa na mowę (OpenRouter)**: model tłumaczy głos od razu na głos przez OpenRouter (ADR-0129). Wystarczy klucz OpenRouter. Tryb kosztuje około 2 USD za godzinę mszy, więc okno pyta o zgodę przed startem. Połączenie jest odnawiane co 4 minuty. OpenRouter rezerwuje środki na każdą rozmowę, więc przed mszą zostaw na koncie i w limicie klucza co najmniej 2 USD ponad koszt transmisji.
- **Gemini - wszystko jednym kluczem**: jedno pole „Klucz Gemini” obsługuje rozpoznawanie mowy, tłumaczenie i syntezę mowy (Gemini API, ADR-0110). W tym zestawie mowa jest rozpoznawana w trakcie mówienia (ADR-0123); gdy połączenie na żywo się zerwie, okno pokazuje ostrzeżenie, a program rozpoznaje całe wypowiedzi i sam wraca do rozpoznawania na żywo.
- **Własny wybór usług**: osobny provider dla każdego etapu — rozpoznawanie mowy: Gemini, Google Cloud, Soniox; tłumaczenie: Gemini, OpenRouter, Cloudflare Workers AI; synteza mowy: Gemini, Google Cloud, Inworld. Przy Cloudflare Workers AI podaj też identyfikator konta (32 znaki 0-9 i a-f, nie klucz API). Pola kluczy pojawiają się tylko dla wybranych usług; ukryte klucze zostają w magazynie.
- **Mowa na mowę (Gemini)**: jeden model Gemini tłumaczy głos od razu na głos (ADR-0124), z tym samym kluczem i jednym z gotowych głosów. Opóźnienie jest najkrótsze, ale tryb kosztuje około 2,2 USD za godzinę, także w czasie ciszy, więc okno pyta o zgodę przed każdym startem. Model może też próbować tłumaczyć śpiew i organy; na ten czas użyj „Wycisz tłumaczenie”. Przy awarii słuchacze słyszą ciszę, a program ponawia połączenie i nigdy sam nie przechodzi na inny zestaw. Odrzuconego klucza nie ponawia.

Język mszy i język tłumaczenia wybierasz zawsze. W trybie lokalnym język mszy jest językiem głównym: zdania po włosku, łacinie i w innych językach program rozpoznaje sam. Głos wybiera się osobno dla każdej syntezy mowy i widać tylko pole wybranej usługi: Gemini ma listę gotowych głosów („Domyślny” albo nazwa), Google Cloud przyjmuje nazwę z prefiksem języka (np. `pl-PL-Wavenet-A`; puste pole = domyślny głos polski, inny język tłumaczenia wymaga nazwy głosu), a Inworld wymaga nazwy głosu (najwyżej 128 znaków). Pole głosu odrzuca wklejony klucz API, a adres serwera albo aplikacji równy zapisanemu kluczowi lub tokenowi blokuje zapis w każdym trybie. Zapis nie blokuje się na nieużywanych polach: zła wartość ukrytego głosu albo identyfikatora konta jest usuwana, a nieużywany głos równy zapisanemu kluczowi znika po cichu. Start transmisji czeka na trwający zapis i nie rusza, gdy zapis został odrzucony. Zmiana trybu na żywo sprawdza to samo co start, zanim zatrzyma transmisję; odmowa zostawia transmisję bez zmian.

Klucze API są zapisywane w systemowym magazynie kluczy (Keychain / Credential Manager / Secret Service), nie w `settings.json`.

## Aktualizacje

Aplikacja sprawdza w tle przy starcie, czy jest nowsza wersja, a wynik pokazuje w sekcji „Aktualizacje” ustawień (z bieżącą wersją). Nową wersję instalujesz przyciskiem „Zainstaluj wersję X”; potwierdzenie to okno w aplikacji (działa też w webview macOS), a pobieranie pokazuje postęp w procentach lub MB. Po instalacji aplikacja uruchomi się ponownie. Instalacja jest zablokowana podczas transmisji, uruchamiania transmisji i pobierania modeli, a wybór trybu lokalnego przed instalacją zatrzymuje silniki lokalne.

Sprawdzenie wymaga internetu, a błąd sieci niczego nie blokuje. Sprawdzenie ma limit czasu, a pobieranie limity połączenia i bezczynności (bez limitu całości). Paczka jest weryfikowana podpisem minisign, a wersja ogłoszona w manifeście musi zgadzać się z wersją zapisaną w podpisie (`requireSignedVersion`); odrzucona paczka nie instaluje się i pokazuje osobny komunikat. Wersje bez klucza podpisującego (build lokalny) nie mają aktualizacji. Instalacje z pakietów `deb`, MSI i rpm aktualizuje się ręcznie: aplikacja pokazuje wtedy komunikat zamiast błędu sieci (ADR-0118).

Klucz publiczny updatera trafia do builda ze zmiennej środowiskowej `TAURI_UPDATER_PUBKEY`; bez niej updater jest wyłączony.

Dla utrzymującego: wydania podpisuje Tauri CLI 2.13.1 (minimum 2.12 — starsze nie zapisują wersji w podpisie, więc `requireSignedVersion` odrzuciłby paczkę). Gdy ustawione są sekrety `TAURI_SIGNING_PRIVATE_KEY` i `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` oraz zmienna `TAURI_UPDATER_PUBKEY`, workflow publikuje podpisane paczki, a job `update-manifest` składa z ich plików `*.sig` manifest `latest.json` (`scripts/broadcaster-update-manifest.mjs`) i wgrywa go do stałego prerelease `broadcaster-desktop-updates`, nigdy nie zastępując nowszej wersji starszą. Bez kluczy build działa jak dotąd, tylko bez aktualizacji.

## Uruchomienie

Wymagania: Rust stable oraz zależności Tauri dla systemu (Windows: WebView2, Linux: WebKitGTK 4.1).

```bash
cd apps/broadcaster-desktop
npx @tauri-apps/cli@2 dev
```

## Budowa

```bash
cd apps/broadcaster-desktop
npx @tauri-apps/cli@2 build
```

## Ikona

Znak pochodzi z ikony aplikacji pielgrzyma (`apps/web/assets/app-icon.svg`), a skrypt dodaje fale nadawania. Po zmianie znaku uruchom w katalogu głównym i zacommituj wynik:

```bash
node scripts/gen-broadcaster-icons.mjs
```

## Testy

```bash
cd apps/broadcaster-desktop/src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Wydania

Po merge do `master`, który zmienia aplikację albo tor w `apps/broadcaster`, workflow buduje instalatory i publikuje je jako prerelease z tagiem `broadcaster-desktop-v<wersja>-build.<run_number>`. macOS i Windows są bez podpisu wydawcy — przy pierwszym uruchomieniu system poprosi o potwierdzenie.

### macOS

Potrzebny jest Mac z układem Apple (M1 lub nowszy) i macOS 13.3 lub nowszy (ADR-0140).

1. Otwórz `.dmg` i przeciągnij „Nadawca” do „Aplikacje”.
2. Uruchom program. Gdy system go zablokuje, wejdź w Ustawienia systemowe → Prywatność i ochrona i kliknij „Otwórz mimo to”.
3. Przy pierwszym starcie transmisji zezwól na użycie mikrofonu. Bez zgody słychać ciszę; zmienisz ją w Prywatność i ochrona → Mikrofon. Po aktualizacji programu system może zapytać ponownie.

## Sidecary (cloudflared, ffmpeg)

Instalatory dołączają dwa programy pomocnicze z `sidecars-manifest.json` (ADR-0109). Workflow pobiera je przed budową przez `scripts/fetch-broadcaster-sidecars.mjs`; pliki lądują w `src-tauri/binaries/` (poza gitem).

| Sidecar       | Wersja                       | Licencja          | Windows | Linux     | macOS                          |
| ------------- | ---------------------------- | ----------------- | ------- | --------- | ------------------------------ |
| `cloudflared` | `2026.12.2`                  | Apache-2.0        | `.exe`  | binarka   | `.tgz`                         |
| `ffmpeg`      | `autobuild-2026-12-20-12-53` | LGPL-2.1-or-later | `.zip`  | `.tar.xz` | `.zip (9.1, GPL-3.0-or-later)` |

Instalatory dołączają `cloudflared` oraz `ffmpeg` dla wszystkich wspieranych platform (Windows, Linux, macOS). Wersje dla Windows i Linux korzystają z wydań `FFmpeg-Builds` na licencji LGPL-2.1-or-later, natomiast dla macOS wykorzystywane są podpisane statyczne binarki 9.1 z [ffmpeg.martin-riedl.de](https://ffmpeg.martin-riedl.de) na licencji GPL-3.0-or-later. `ffmpeg` jest uruchamiany jako osobny proces (sidecar), nie jest linkowany z kodem aplikacji. Szczegóły licencyjne i źródła opisuje [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Na macOS instalator zawiera też `whisper-server` (MIT), budowany ze źródeł przez `scripts/ci/build-whisper-server-macos.sh`, bo whisper.cpp go nie wydaje (ADR-0140).

Pozostałe silniki lokalne (STT/MT/TTS) **nie są** sidecarami instalatora: są pobierane przy pierwszym użyciu trybu lokalnego z oficjalnych wydań GitHub i rozpakowywane do katalogu danych aplikacji (ADR-0116, `apps/broadcaster/src/models.rs`).

```bash
# pobranie sidecarów dla targetu (domyślnie do src-tauri/binaries)
node scripts/fetch-broadcaster-sidecars.mjs --target x86_64-unknown-linux-gnu
# sama walidacja manifestu
node scripts/fetch-broadcaster-sidecars.mjs --validate
```
