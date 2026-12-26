# ADR-0146: Dziennik sesji, podgląd kroków i źródło z pliku lub linku

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie po próbie na żywo), agent (rozwiązanie)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #898
- **Zmienia:** [ADR-0124](0124-tlumaczenie-mowa-na-mowe-gemini.md) pkt 9 (tekst nie trafia do plików)

## Kontekst

Po nieudanej próbie na żywo nie było wiadomo, co się stało: program pokazywał tylko ostatnie zdanie i nic nie zapisywał. Przyczyny trzeba było odtwarzać z nagrania mszy, bez śladu po tym, co program naprawdę usłyszał, odrzucił i zgubił. Próbę dało się też zrobić tylko mikrofonem.

## Decyzja

1. **Każda transmisja zapisuje dziennik** w folderze danych aplikacji (`sesje/<data>_<godzina>.jsonl`), od razu w trakcie pracy. Jedna linia to jedno zdarzenie w JSON. Program pokazuje folder i otwiera go przyciskiem.
2. **Każdy fragment mowy ma numer i ślad przez wszystkie kroki:** wyłapany, rozpoznany (tekst, język, czas), przetłumaczony, przeczytany, nadany z opóźnieniem liczonym od końca wypowiedzi. Zapisany jest też fragment odrzucony, zgubiony w kolejce i zakończony błędem, z powodem.
3. **Dziennik zawiera też:** wersję programu, rozmieszczenie modeli, ustawienia bez adresów i kluczy, wolną pamięć karty po wczytaniu modeli, poziom dźwięku co 5 sekund oraz błędy i ponowne starty silników.
4. **Teksty mszy trafiają do dziennika.** Bez nich nie da się wyjaśnić złego tłumaczenia. Plik zostaje na komputerze nadawcy i nic go nigdzie nie wysyła. Zostaje 10 ostatnich sesji, starsze program usuwa sam.
5. **Dźwięk zapisuje się tylko po zaznaczeniu** „Zapisuj też dźwięk” (ok. 115 MB na godzinę). Domyślnie jest wyłączony.
6. **Okno pokazuje ostatnie fragmenty** z tych samych danych, które idą do pliku: na którym kroku jest każdy, ile trwał każdy krok i dlaczego coś pominięto.
7. **Nowe źródło „Plik lub link”.** Dźwięk odtwarza zwykły odtwarzacz w oknie (pauza, przewijanie), a do potoku płynie w tym samym tempie, w jakim gra. Dalej idzie tą samą drogą co mikrofon. Głośność w głośnikach ma osobny suwak, bo suwak odtwarzacza ściszałby też dźwięk dla tłumacza. Nagranie rusza, gdy transmisja jest już na żywo, więc początek mszy nie przepada. Źródło działa tylko z tłumaczeniem maszynowym. Z linku (tylko `https://`) pobiera sam dźwięk program `yt-dlp`, jeśli jest zainstalowany; aplikacja go nie dołącza. Pobrany plik jest usuwany zaraz po wczytaniu.
8. **Tryby online na razie mają mniej danych.** W trybie „mowa na mowę” nie ma fragmentów, więc dziennik zawiera tylko ustawienia, poziom dźwięku i koniec transmisji. Przy rozpoznawaniu w trakcie mówienia opóźnienie nie zawiera czasu rozpoznania. Reszta należy do #899.
9. Bez nowych zależności.

## Konsekwencje

### Pozytywne

- Po nieudanej mszy wystarczy jeden plik, żeby zobaczyć, który krok zawiódł.
- Te same nagrania można puszczać wielokrotnie i porównywać wyniki.

### Negatywne / koszty

- Na dysku nadawcy zostają słowa wypowiedziane podczas mszy, także imiona z modlitw. Dlatego są tylko lokalnie i najwyżej z 10 ostatnich sesji.
- Dziennik jest jeden na cały program, bo naraz działa jedna transmisja.
- Odtwarzacz omija mikrofon, więc nie zastępuje próby w kościele.

## Rozważone alternatywy

| Alternatywa                               | Dlaczego odrzucona                                                                                    |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Zapis dopiero po naciśnięciu przycisku    | Po awarii albo zamknięciu okna nie byłoby czego zapisać. Zapis ciągły kosztuje kilka linii na zdanie. |
| Dziennik bez tekstów                      | Nie pokazuje, czy zawiodło rozpoznawanie, czy tłumaczenie.                                            |
| Biblioteka `tracing`                      | Nowa zależność, a potrzebny jest jeden plik i lista dla okna.                                         |
| Dekodowanie pliku w Ruście przez `ffmpeg` | Odtwarzacz trzeba by napisać od zera. Przeglądarka w oknie już go ma.                                 |
| Dołączenie `yt-dlp` do instalatora        | Starzeje się w kilka tygodni i musiałby mieć własne aktualizacje.                                     |
