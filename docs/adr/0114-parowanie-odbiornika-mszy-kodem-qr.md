# ADR-0114: Parowanie odbiornika mszy z aplikacją nadawcy kodem QR

- **Status:** Proponowany
- **Data:** 2026-12-21
- **Decydenci:** właściciel repozytorium (zakres zapisany w #652)
- **Dotyczy:** #652, [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0054](0054-obecnosc-qr-kropka-i-kamera.md), [ADR-0112](0112-usuniecie-toru-cordova-i-odtwarzanie-mszy-w-tle-pwa.md)

## Kontekst

ADR-0109 dał `/msza` wybór źródła **Serwer** albo **Adres** (URL HTTPS z aplikacji nadawcy) i zostawił skaner QR poza MVP. W terenie pielgrzym (30–70 lat, telefon) musi przepisać losowy adres tunelu `https://….trycloudflare.com/s/<token>/stream.mp3` — to główne źródło błędów i opóźnień przed mszą. Aplikacja nadawcy już rysuje QR adresu tunelu (crate `qrcode`), a `packages/ui` ma skaner kamerą z `@zxing/library` (ADR-0054). Brakuje wspólnego formatu treści kodu, którą odbiornik umie zinterpretować, i linku, który zadziała także po zeskanowaniu zwykłym aparatem telefonu.

## Decyzja

Przyjmujemy **link parowania** jako kontrakt między aplikacją nadawcy a odbiornikiem `/msza`:

| Treść kodu QR / linku | Znaczenie w odbiorniku |
| --- | --- |
| `<adres aplikacji>/msza?adres=<URL HTTPS strumienia, zakodowany procentowo>` | źródło **Adres**, wpisany i zapamiętany strumień |
| `<adres aplikacji>/msza?zrodlo=serwer` | źródło **Serwer** |
| `https://…` (sam adres strumienia) | źródło **Adres** |

1. **Nadawca** (`apps/broadcaster-desktop`) ma w ustawieniach opcjonalny „Adres aplikacji pielgrzyma” (`app_url`, tylko `https://`, zapis w `settings.json`). Polecenie Tauri `get_pairing` buduje link: w trybie Tunel `…/msza?adres=…` (bez `app_url` — sam adres tunelu), w trybie Serwer `…/msza?zrodlo=serwer` (bez `app_url` — brak kodu). QR jest renderowany w Ruście (`qrcode`, SVG) i pokazywany w oknie oraz w powiększeniu do skanowania z odległości. Pole `tunnel_qr_svg` w statusie znika — zastępuje je kod parowania.
2. **Odbiornik** (`packages/ui`): czysta funkcja `parseLiveMassPairing` rozpoznaje trzy formy z tabeli i odrzuca wszystko inne (`http://`, `javascript:`, puste i obce ciągi, `adres` bez HTTPS). `LiveMassPanel` ma przycisk „Skanuj kod QR”, który otwiera istniejący skaner (`ChatQrScannerDialog`, bez nowej zależności). Błędny kod pokazuje komunikat i **nie** nadpisuje poprzedniego adresu.
3. **Wejście z linku**: `/msza` w `apps/web` i `/funkcje/msza` w `apps/admin` czytają `?adres=` / `?zrodlo=serwer`, parują odbiornik i usuwają parametry z paska adresu (`router.replace`). Odtwarzanie **nie** startuje samo — przeglądarki blokują autoodtwarzanie bez gestu; pielgrzym widzi potwierdzenie i jeden przycisk „Słuchaj”.

Adres strumienia nadal nie trafia do API ani logów (ADR-0109); zostaje w `localStorage` urządzenia.

## Konsekwencje

### Pozytywne

- Parowanie jednym skanem, także aparatem telefonu poza aplikacją.
- Jeden format dla QR nadawcy, skanera i linku — testowany po obu stronach (`cargo test`, Vitest).
- Zero nowych zależności (Rust: `qrcode` już jest; web: `@zxing/library` już jest).

### Negatywne / koszty

- Link `?adres=` może przyjść z dowolnego źródła (np. wiadomości) i wskazać obcy strumień HTTPS. Ryzyko jak przy wklejeniu adresu ręcznie: odbiornik przyjmuje tylko HTTPS, pokazuje sparowany adres i nie odtwarza bez kliknięcia.
- Organizator musi raz wpisać adres aplikacji pielgrzyma w nadawcy, żeby kody były linkami (bez tego tryb Tunel daje sam adres strumienia, a tryb Serwer — brak kodu).

### Neutralne

- Kod tunelu bez `cloudflared` (`http://127.0.0.1…`) zostaje wygenerowany, ale odbiornik go odrzuci — to tryb wyłącznie deweloperski.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Sam adres strumienia w QR | Aparat telefonu otwiera wtedy plik MP3 w przeglądarce zamiast aplikacji; brak trybu Serwer. |
| Własny schemat (`ordynariat://…`) | PWA nie rejestruje schematów na iOS; zwykły aparat nie otworzy aplikacji. |
| Parowanie przez API (kod wpisywany w obu aplikacjach) | Wymaga sieci i serwera; tunel ma działać bez API (ADR-0109). |
| Automatyczne „Słuchaj” po zeskanowaniu | Polityka autoodtwarzania przeglądarek; dźwięk bez zgody użytkownika. |

## Powiązane

- Issues: #652
- Dokumentacja: `apps/broadcaster-desktop/README.md`
