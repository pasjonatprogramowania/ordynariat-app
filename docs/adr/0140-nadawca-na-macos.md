# ADR-0140: Nadawca na macOS z własnym silnikiem rozpoznawania mowy

- **Status:** Zatwierdzony
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie), agent (sposób)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, `.github/workflows`
- **Zmienia:** [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md) pkt 4 (silniki poza instalatorem), tylko dla rozpoznawania mowy na macOS

## Kontekst

Instalator dla macOS powstaje od [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), ale nikt nie sprawdzał, czy program na nim działa. Przegląd wykazał:

- Tryb lokalny nie rusza. whisper.cpp nie wydaje programu `whisper-server` dla macOS, a bez niego nie ma rozpoznawania mowy.
- Program nie podaje powodu użycia mikrofonu (`NSMicrophoneUsageDescription`). macOS bez tego nie daje dźwięku z mikrofonu i może zamknąć program.
- Paczka nie ma podpisu, nawet lokalnego (ad hoc). Na komputerach z układem Apple system uznaje program pobrany z internetu za uszkodzony.
- CI nie uruchamia na macOS żadnego testu.

## Decyzja

Przyjmujemy, że `whisper-server` dla macOS budujemy sami ze źródeł i dołączamy do instalatora.

1. Skrypt `scripts/ci/build-whisper-server-macos.sh` buduje go z tego samego wydania co na Windows i Linuksie (`b5907`), z przypiętego commita. To jeden plik z obsługą karty Apple (Metal), bez dodatkowych bibliotek.
2. Ten sam plik liczy na karcie i na procesorze. Na procesorze dostaje `--no-gpu`.
3. Paczka ma opis użycia mikrofonu, uprawnienie do dźwięku i podpis ad hoc. Notaryzacja u Apple dalej wymaga płatnego konta i osobnej decyzji. Do tego czasu użytkownik potwierdza pierwsze uruchomienie przyciskiem „Otwórz mimo to”.
4. Testy na macOS:
   - przy każdej zmianie nadawcy: te same testy co na Windows i Linuksie;
   - przy każdej zmianie nadawcy: budowa paczki, sprawdzenie podpisu, opisu mikrofonu i dołączonych programów oraz start okna;
   - przy zmianie silników i na żądanie: cały tor na prawdziwych modelach, liczony na procesorze. Systemowy głos mówi po francusku, a test sprawdza rozpoznany tekst, polskie tłumaczenie i dźwięk. Na karcie sprawdzamy tylko rozpoznanie i tłumaczenie, bo wirtualna karta w CI jest za wolna na transmisję.
5. Wspieramy układy Apple (M1 i nowsze) z macOS 13.3 lub nowszym, bo tego wymagają gotowe silniki llama.cpp i codec.cpp. Komputerów Mac z procesorem Intel nie.

## Konsekwencje

### Pozytywne

- Program działa na Macu także bez internetu i bez kosztu.
- Zepsucie wersji dla macOS wychodzi w PR, a nie u organizatora.

### Negatywne / koszty

- Budowa silnika wydłuża wydanie dla macOS o kilka minut, a instalator rośnie o kilka MB.
- Nową wersję whisper.cpp trzeba podnosić w dwóch miejscach: w `models.rs` i w skrypcie.
- Maszyny GitHuba nie mają mikrofonu ani prawdziwej karty Apple. Zgodę na mikrofon, szybkość i dźwięk z miksera trzeba sprawdzić na prawdziwym Macu.
- Gdy program zostanie zabity siłą, silniki na macOS mogą zostać w tle, bo system nie ma odpowiednika zabezpieczeń z Windows i Linuksa.

### Neutralne

- Podpis ad hoc zmienia się z każdą wersją, więc po aktualizacji macOS może ponownie zapytać o mikrofon.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobne wydanie z samym silnikiem i pobieranie jak na Windows | Trzeba utrzymywać dodatkowe publiczne wydanie. Dołączenie kilku MB jest prostsze. |
| Instalacja przez Homebrew | Osoba nietechniczna tego nie zrobi. |
| Tylko tryb online na macOS | Wbrew zasadzie: tryb lokalny jest domyślny, a online wymaga zgody. |

## Powiązane

- [ADR-0106](0106-zrodlo-modeli-nadawcy.md), [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md), issue #583
