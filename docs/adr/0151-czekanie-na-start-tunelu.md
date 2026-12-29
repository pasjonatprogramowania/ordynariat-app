# ADR-0151: Odtwarzacz czeka, aż świeży tunel zacznie odpowiadać

- **Status:** Proponowany
- **Data:** 2026-12-27
- **Decydenci:** agent (pomiar i projekt), właściciel (do akceptacji)
- **Dotyczy:** `packages/ui/src/composables/useLiveMassPlayer.ts`, `packages/ui/src/components/LiveMassPanel.vue`, `apps/web/src/components/LiveMassMiniBar.vue`
- **Rozszerza:** [ADR-0144](0144-tunel-krotkie-porcje-hls.md) pkt 3, [ADR-0112](0112-usuniecie-toru-cordova-i-odtwarzanie-mszy-w-tle-pwa.md)

## Kontekst

Tymczasowy tunel Cloudflare po starcie transmisji potrafi przez ok. minutę nie odpowiadać: prośby wiszą po 8 s albo od razu wracają z błędem 530.
Odtwarzacz robił 5 ponownych prób i pokazywał błąd. Słuchacz, który nacisnął „Słuchaj” na początku mszy, nie słyszał nic, dopóki sam nie zaczął od nowa.

Strona nie wie, czy transmisja przez tunel trwa. Status „Na żywo” dotyczy tylko Icecasta, polityka CSP nie pozwala pytać tunelu przez `fetch`,
a element `<audio>` nie podaje kodu odpowiedzi. Tunel przed startem i tunel po końcu transmisji wyglądają tak samo.

Pomiar 2026-12-27, Chrome bez okna, prawdziwy nadajnik za serwerem próbnym, który przez pierwsze 75 s nie odpowiada:

| Zachowanie tunelu | Dotąd | Po zmianie |
| --- | --- | --- |
| prośby wiszą 8 s | błąd po 63 s, 0 z 18 zdań | gra sam po 77 s, potem bez braków |
| prośby od razu odrzucane | błąd po 6 s, 0 z 18 zdań | gra sam po 72 s, potem bez braków |

Prawdziwy zimny tunel tego samego dnia odmawiał (530) przez 35 s. Dotąd: błąd po 6 s i 0 z 22 zdań.
Po zmianie dźwięk ruszył sam po 32 s, a w przeglądarce bez HLS po 45 s. Potem słychać było to samo co przez rozgrzany tunel.
W innej próbie odmowy przeplatały się z dobrymi odpowiedziami przez pierwsze 30 s (5 z 13 próśb).

## Decyzja

Przyjmujemy **czekanie na pierwszy dźwięk do 3 minut** dla adresów z aplikacji nadawcy (`/s/<token>/stream.mp3`).

1. Dopóki adres ani razu nie zagrał, odtwarzacz ponawia próbę co 3 s po błędzie albo po 8 s ciszy. Zamiast błędu strona pisze, że czeka na początek transmisji.
2. Po 3 minutach bez dźwięku pokazuje błąd. To prawie na pewno adres z poprzedniej mszy.
3. Po pierwszym dźwięku odtwarzacz ponawia próby przez 3 minuty, a nie 5 razy (zmiana z 2026-12-29, #958). To dłużej niż ok. 2 minuty prób nadajnika, więc jego przerwa nie kończy słuchania.
   - Odstępy rosną: 3, 5, 10, 15 s, każdy z losową zmianą ±30%, żeby słuchacze nie łączyli się w tej samej chwili. Losowa zmiana dotyczy też czekania na start (pkt 1).
   - Źródło Serwer: gdy status mówi „na żywo”, próby trwają bez limitu. Gdy mówi, że transmisji nie ma, po 3 minutach strona wraca do spokojnego „Brak transmisji”, bez błędu.
   - Źródło Adres: strona nie zna statusu, więc po 3 minutach pokazuje błąd.
   - Gdy próby ustały same, dźwięk wraca po statusie „na żywo” (Serwer) albo po jednej próbie przy powrocie do karty (Adres). Działa to najwyżej 30 minut od ustania prób, żeby następna msza nie włączyła dźwięku sama. „Zatrzymaj” i pauza to wyłączają.
4. Na zwykły strumień `stream.mp3` strona przechodzi dopiero po trzeciej odmowie listy porcji, a nie po pierwszej. Jedna odmowa świeżego tunelu dawała 15 s opóźnienia do końca mszy zamiast 5 s.
5. Pierwszy dźwięk zwykłego strumienia przez tunel ma 20 s zamiast 8 s, bo pierwsze bajty przychodzą po 12–15 s (ADR-0144).
6. Blokada odtwarzania przez przeglądarkę to od razu błąd: pomaga tylko dotknięcie przycisku.

Punkty 1, 2, 4 i 5 nie dotyczą źródła Serwer (Icecast) ani obcych adresów.

## Konsekwencje

### Pozytywne

- Słuchacz naciska „Słuchaj” raz, także przed gotowością tunelu.
- Bez nowej zależności, bez zmiany CSP i bez zmian w aplikacji nadawcy.

### Negatywne / koszty

- Stary adres pokazuje błąd dopiero po 3 minutach. Tekst na stronie podpowiada wtedy nowy kod QR.
- Po końcu mszy przez tunel błąd pojawia się po 3 minutach, a nie po kilkunastu sekundach.
- Ze starszym nadawcą bez HLS dźwięk rusza o 6 s później.

### Neutralne

- iPhone i Android trzeba sprawdzić na prawdziwych telefonach (#866).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Pytanie tunelu przez `fetch` | Wymaga wyjątku w `connect-src` dla `*.trycloudflare.com`. |
| Nadawca pokazuje kod QR dopiero, gdy tunel odpowiada | Dobre uzupełnienie, ale tunel gotowy z jednego miejsca bywa niegotowy z innego. Zmiana w innej aplikacji. |
| Próby bez końca | Stary adres nigdy nie pokazałby błędu, a telefon traciłby baterię. |

## Powiązane

- Issues: #878, #866, #958
