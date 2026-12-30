# ADR-0159: Chromium od 161 dostaje strumień mszy przez MediaSource

- **Status:** Proponowany
- **Data:** 2026-12-30
- **Decydenci:** właściciel (do akceptacji), agent (pomiar i sposób wdrożenia)
- **Dotyczy:** `packages/ui/src/composables/useLiveMassPlayer.ts`, issue #1000, #939
- **Rozszerza:** [ADR-0112](0112-usuniecie-toru-cordova-i-odtwarzanie-mszy-w-tle-pwa.md), [ADR-0135](0135-start-strumienia-od-pelnej-ramki.md)

## Kontekst

Chrome 161 wychodzi dla wszystkich 2027-01-19, a dla części osób 2027-01-06. Element `<audio>`
z długim strumieniem MP3 nie zaczyna w nim grać, dopóki nie zbierze ok. 62–65 s dźwięku. Nasz odtwarzacz
wcześniej uznaje połączenie za zerwane i łączy się od nowa, więc słuchacz nie usłyszy mszy.

Pomiar 2026-12-30, serwer naśladujący Icecasta, mono 24 kHz, 64 kb/s, czas do gotowości dźwięku:

| Sposób | Chrome 159 | Chrome 161.0.8219.4 |
| --- | --- | --- |
| `<audio>`, zapas 42 kB (ADR-0135) | 0,7 s | brak przez 40 s |
| `<audio>`, zapas 120 kB | 0,7 s | brak przez 40 s |
| `<audio>`, zapas 200 kB | 0,8 s | 37,8 s |
| MediaSource, zapas 42 kB | 0,8 s | 0,9 s |

## Decyzja

Przyjmujemy MediaSource dla źródła „Serwer” w przeglądarkach z silnikiem Chromium od wersji 161.

1. Strona pobiera strumień przez `fetch` i dokłada go do `SourceBuffer` typu `audio/mpeg`.
2. Inne przeglądarki i starsze Chromium zostają przy zwykłym adresie w `<audio>`. Tam nic nie jest zepsute.
3. Wersję rozpoznaje `navigator.userAgent`, bo tej wady nie da się wykryć inaczej niż czekaniem.
4. Zagrany dźwięk starszy niż 30 s jest usuwany z pamięci.
5. Koniec lub zerwanie strumienia kończy się zdarzeniem `ended` albo `error`, więc ponowne łączenie działa jak dotąd.
   Brak danych zgłasza `waiting`, tak jak przy HLS.
6. Tryb Tunel zostaje bez zmian: Chromium używa tam HLS (ADR-0144), a CSP nie pozwala na `fetch` do tunelu.

## Konsekwencje

### Pozytywne

- Dźwięk rusza w Chrome 161 po ok. 1 s, bez dodatkowego opóźnienia mszy.
- Bez zmian na serwerze, w CSP i w aplikacji nadawcy. Bez nowych zależności.

### Negatywne / koszty

- Drugi sposób podawania dźwięku do utrzymania. Usuniemy go, gdy Chromium naprawi zwykły strumień.
- Zwykły strumień w trybie Adres zostaje bez poprawki, bo CSP nie pozwala na `fetch`: adres spoza tunelu i nadawca bez HLS nie zagrają w Chrome 161.
- Pobieraniem steruje strona, a nie przeglądarka. Granie przy zgaszonym ekranie trzeba sprawdzić na telefonie z Androidem.

### Neutralne

- Przeglądarka z ukrytą lub zmienioną nazwą wersji użyje zwykłego adresu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zapas na serwerze ponad 62 s | Opóźnia mszę o ponad minutę wszystkim słuchaczom. |
| Inny `Content-Type`, nagłówki Icecasta, odpowiedź 206, udawana długość | Sprawdzone, nie pomagają. |
| Pusty nagłówek ID3 na początku | Sprawdzone, nie pomaga, a w Chrome 159 opóźnia start. |
| HLS z serwera | Wymaga nowej usługi obok Icecasta. |
| MediaSource we wszystkich przeglądarkach | Zmienia działające odtwarzanie bez potrzeby; iPhone nie ma `MediaSource`. |
| Czekać na poprawkę w Chrome | Nie wiadomo, czy zdąży przed wydaniem. |

## Powiązane

- Issues: #1000, #939
- ADR-0144 (HLS w tunelu), ADR-0151 (ponowne łączenie)
