# ADR-0135: Strumień dla słuchacza zaczyna się od pełnej ramki, z zapasem 5 s

- **Status:** Proponowany
- **Data:** 2026-12-25
- **Decydenci:** właściciel (cel: mniejsze opóźnienie odtwarzacza), agent (sposób, do akceptacji w PR)
- **Dotyczy:** `infra/icecast`, `apps/broadcaster/src/tunnel.rs`, issue #866
- **Rozszerza:** [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), [ADR-0131](0131-dzwiek-24-khz-do-sluchacza.md)

## Kontekst

Odtwarzacz w przeglądarce był ok. 8,5 s za nadawcą. Zmiana zapasu serwera ani przepływności nic nie dawała.

Przyczyna: serwer tnie strumień MP3 w dowolnym miejscu, zwykle w środku ramki. Chromium musi wtedy
sam rozpoznać format i zbiera ok. 8,4 s dźwięku, zanim zacznie grać. Gdy strumień zaczyna się od pełnej ramki,
gra od razu, a opóźnienie zależy tylko od zapasu z serwera.

Pomiar w Chromium 25.12.2026, strumień 64 kb/s ucięty w środku ramki, serwer pomiarowy naśladujący Icecasta:

| Początek strumienia | Zapas serwera | Opóźnienie | Zacięcia w 40 s |
| --- | --- | --- | --- |
| ucięta ramka | 0–65 535 B | 8,3–8,5 s | 0 |
| pełne ramki ciszy | 32 000 B | 4,4 s | 2 |
| pełne ramki ciszy | 40 600 B | 5,4 s | 0 |
| pełne ramki ciszy | 65 535 B | 8,5 s | 0 |

## Decyzja

1. Każdy nowy słuchacz dostaje najpierw krótki plik ciszy `infra/icecast/msza-intro.mp3`: 7 pełnych ramek, 0,17 s.
2. Zapas na start to ok. 5 s dźwięku: `burst-size` 42 000 B w Icecaście (po odjęciu bloku na ciszę 40 600 B) i 40 000 B w trybie Tunel.
3. Plik ma ten sam format co strumień: MPEG-2 Layer III, 24 kHz, mono.
4. Plik ma 1400 B (ramki i dopełnienie zerami). Icecast 2.4.4 odejmuje jego długość od zapasu blokami po 1400 B, a przy długości, która nie jest wielokrotnością 1400 B, licznik się przekręca i zapas znika.

## Konsekwencje

### Pozytywne

- Opóźnienie odtwarzacza spada o ok. 3 s, z 8,5 s do 5,4 s.
- Dźwięk rusza od razu także w trybie Tunel. Wcześniej słuchacz czekał tam na zebranie zapasu.
- Bez zmian w odtwarzaczu, bez nowych zależności i bez większego zużycia danych.

### Negatywne / koszty

- Mniejszy zapas gorzej znosi przerwy sieci. Przy przerwach po 3 s co 12 s było jedno zacięcie w minucie, potem opóźnienie samo urosło do 7,3 s i dźwięk się nie rwał.
- Zmiana częstotliwości próbkowania strumienia wymaga nowego pliku ciszy. Przy innej częstotliwości odtwarzanie staje.
- Aplikacja nadawcy starsza niż build 32 nadaje w 16 kHz, więc z nowym serwerem słuchacz nic nie usłyszy (sprawdzone w Chromium). Najpierw aktualizujemy aplikację, potem wdrażamy serwer.

### Neutralne

- iPhone i Android trzeba zmierzyć na prawdziwych telefonach. Pomiar powyżej to Chromium na komputerze.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Szybsze odtwarzanie w przeglądarce | Leczy skutek, zmienia brzmienie i wymaga kodu w odtwarzaczu. Można dodać później. |
| Przepływność 128 kb/s | Podwaja zużycie danych, a bez pełnej ramki nic nie daje. |
| Zapas 32 000 B lub mniejszy | Zacięcia także na dobrym łączu. |
| WebRTC | Odrzucone w ADR-0105. |

## Powiązane

- Issues: #866, #672
