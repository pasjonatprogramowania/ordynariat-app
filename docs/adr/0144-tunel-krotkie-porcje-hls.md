# ADR-0144: Tryb Tunel nadaje krótkie, zamknięte porcje (HLS)

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** agent (pomiar i projekt), właściciel (do akceptacji)
- **Dotyczy:** `apps/broadcaster/src/tunnel.rs`, `apps/broadcaster/src/hls.rs`, `packages/ui/src/composables/useLiveMassPlayer.ts`, issue #878
- **Rozszerza:** [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md) pkt 3, [ADR-0135](0135-start-strumienia-od-pelnej-ramki.md)

## Kontekst

Tymczasowy tunel Cloudflare wstrzymuje początek długiej odpowiedzi i oddaje ją blokami po 131 072 bajty, czyli po 16 s dźwięku.
Nowy słuchacz czeka 12–15 s na pierwszy dźwięk. Nagłówki, inne typy treści, HTTP/2 i wypełniacz nic nie dały (#878).
Cel: pierwszy dźwięk do 3 s, bez przerw dłuższych niż 1 s w pierwszych 2 minutach, także na telefonie ze zgaszonym ekranem.

Pomiar 2026-12-26: serwer próbny, prawdziwy tunel `trycloudflare.com`, ton MP3 64 kb/s, po 130 s.

| Droga | Pierwsze bajty | Najdłuższa przerwa w bajtach | Pierwszy dźwięk w Chrome 159 | Najdłuższa cisza w Chrome |
| --- | --- | --- | --- | --- |
| Jeden długi strumień (dotąd) | 11,9–15,3 s | 16,1 s | 13,0 s | brak po starcie |
| WebSocket | 0,3–2,8 s | 3,2–3,5 s | nie mierzono | nie mierzono |
| HLS, porcje 1 s | 0,7–3,0 s | 3,1–3,8 s | 0,7–1,2 s | 0,1 s |
| HLS, porcje 2 s | jak wyżej | jak wyżej | 0,7–0,9 s | 0,1 s |

Przerwy w bajtach po 3–4 s wystąpiły na każdej drodze naraz, więc pochodzą z łącza. Przykrywa je zapas odtwarzacza.
Gdy serwer próbny celowo milczał 3 s co 12 s, porcje 1 s dały ciszę 0,6 s, a porcje 2 s żadnej.

Po wdrożeniu, prawdziwy serwer nadawcy i strona `/msza` przez tunel:

- Chrome 159 na komputerze gra po 0,8–1,5 s. Przez resztę 130 s dźwięk jest ciągły.
- Na samym starcie Chrome gra krótki urywek i jeszcze raz doczytuje: przerwa 0,1–1,0 s, zakończona w ciągu ok. 2,5 s od naciśnięcia.
- Chrome 133 na emulatorze Androida 16 gra po 1,3–2,1 s (5,4 s tuż po starcie emulatora), także przy zgaszonym ekranie.

## Decyzja

Przyjmujemy **HLS odtwarzany przez samą przeglądarkę**, bez nowej biblioteki.

1. Serwer nadawcy dzieli gotowe ramki MP3 na porcje po ok. 2 s w kontenerze MPEG-TS i trzyma je w pamięci.
2. Nowe adresy obok starego: `/s/<token>/live.m3u8` (lista 6 porcji) i `/s/<token>/<numer>.ts`. Stary `/s/<token>/stream.mp3` działa bez zmian.
3. Kod QR i adres do skopiowania się nie zmieniają. Strona `/msza` sama zamienia `stream.mp3` na `live.m3u8`, gdy przeglądarka zna HLS. Gdy HLS nie ruszy (starszy nadawca, inna przeglądarka), od razu wraca do `stream.mp3`.
4. Odpowiedzi HLS mają `Content-Length` i zostawiają połączenie otwarte. Bez tego każda porcja zajmowałaby na komputerze nadawcy nowy port na ok. 2 minuty.
5. Strona dodaje do adresu listy losowy numer `?s=…`, tylko do liczenia słuchaczy. Serwer trzyma go w pamięci i zapomina po 10 s ciszy.

### Limit słuchaczy

- Cloudflare przyjmuje do 200 żądań naraz. Długi strumień zajmuje jedno miejsce przez cały czas, więc limit to 200 osób.
- Słuchacz HLS wysyła ok. 1 krótkie żądanie na sekundę. Przy zmierzonym czasie 0,25–0,4 s zajmuje średnio 0,25–0,4 miejsca, więc 200 miejsc wystarcza obliczeniowo dla 500–800 osób.
- Aplikacja zostaje przy limicie **200 słuchaczy** (oba adresy razem), z zapasem na wolniejsze łącza.
  Limit rozróżnia osoby po numerze, który strona dodaje do adresu listy; zewnętrzne odtwarzacze bez numeru liczą się razem jako jeden słuchacz.
- **W praktyce pierwszy kończy się upload nadawcy:** ok. 80 kb/s na słuchacza. Przy zmierzonym uploadzie 2,2 Mb/s 25 osób słuchało bez zacięć, a przy 40 zacinało się wszystkim. Dla 100 osób potrzeba ok. 8 Mb/s, dla 200 ok. 16 Mb/s. To dotyczy także starego strumienia.

## Konsekwencje

### Pozytywne

- Pierwszy dźwięk po ok. 1 s zamiast 12–15 s, także po zerwaniu połączenia.
- Porcje pobiera przeglądarka, a nie skrypt strony, więc zgaszony ekran nie przerywa dźwięku (sprawdzone na emulatorze Androida, na iPhonie nie).
- Bez nowej zależności, bez konta Cloudflare i bez zmiany CSP (porcje podlegają `media-src`).

### Negatywne / koszty

- Słuchacz jest ok. 7–10 s za nadawcą (trzy porcje zapasu). W trybie Serwer jest to ok. 5,4 s (ADR-0135).
- Własny zapis MPEG-TS (ok. 100 linii) trzeba utrzymywać.
- Po zerwaniu transmisji przeglądarka przy HLS nie zgłasza błędu, tylko czeka. Strona sama łączy się ponownie po 8 s bez dźwięku.
- Chrome nie gra porcji w czystym MP3 (sprawdzone), dlatego kontener jest konieczny.

### Neutralne

- Firefox na komputerze nie zna HLS i zostaje przy `stream.mp3` z dawnym opóźnieniem.
- iPhone i Android trzeba zmierzyć na prawdziwych telefonach (#866).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| WebSocket | Równie szybki, ale dźwięk podaje skrypt strony, który telefon usypia po zgaszeniu ekranu; wymaga też wyjątku w `connect-src`. |
| Pobieranie porcji skryptem (`fetch` + MSE) | Te same wady co WebSocket. |
| Biblioteka `hls.js` | Zbędna: Chrome i Safari grają HLS same. |
| Porcje 1 s | O ok. 3 s mniejsze opóźnienie, ale cisza przy przerwach sieci po 3 s. |
| Pamięć podręczna Cloudflare dla porcji | Tymczasowy tunel jej nie używa (`DYNAMIC` także przy `Cache-Control: public`). |
| Stały tunel na własnej domenie | Wymaga konta i domeny właściciela; cel osiągnięty bez niego. |

## Powiązane

- Issues: #878, #866
- Dokumentacja: [`apps/broadcaster/README.md`](../../apps/broadcaster/README.md)
