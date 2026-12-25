# ADR-0123: Strumieniowe rozpoznawanie mowy Gemini Live

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** właściciel (wybór `gemini-transcribe-live-1` i klucza w nagłówku, #671), agent (kształt kontraktu i biblioteka WebSocket, do akceptacji w PR)
- **Zmienia:** [ADR-0122](0122-modele-gemini-w-presecie-nadawcy.md) w części o domyślnym STT presetu Gemini; `gemini-transcribe-1` zostaje trybem zapasowym
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issues #671, #672

## Kontekst

Potok nadawcy czeka na koniec wypowiedzi, wysyła całe nagranie i dopiero wtedy dostaje tekst. Przy długim zdaniu
słuchacz czeka na rozpoznanie, które mogło trwać już w trakcie mówienia. Według pomiaru właściciela z 2026-12-21
`gemini-transcribe-live-1` daje pierwszy tekst po 0,78 s, a tekst końcowy około 1,2 s po końcu mowy.

Gemini Live API działa przez WebSocket. Sesja trwa do około 10 minut, a serwer zamyka ją po 120 s bez wiadomości.
W `apps/broadcaster` nie ma dziś klienta WebSocket.

## Decyzja

1. Preset Gemini używa domyślnie `gemini-transcribe-live-1`. Tłumaczenie i synteza zostają jak w ADR-0122.
2. Powstaje osobny kontrakt `StreamingStt`: przyjmuje kolejne porcje dźwięku i oddaje zdarzenia (tekst cząstkowy,
   tekst końcowy, błąd). Nie blokuje wątku dźwięku. Istniejący kontrakt `Stt` pozostaje bez zmian.
3. Tekst końcowy przechodzi przez `transcript_filter` i trafia do kolejki tłumaczenia. Etapy MT, TTS i wyjście są te same.
   Pauza tłumaczenia wycofuje także tekst sprzed pauzy. W trakcie pauzy zamiast dźwięku idzie cisza.
4. Dźwięk idzie w porcjach 100 ms, PCM16 16 kHz. Cisza też jest wysyłana, bo podtrzymuje sesję (sam Ping nie wystarcza).
   Granice wypowiedzi wyznacza lokalny VAD (ADR-0121 pkt 7): po fragmencie zakończonym ciszą 400 ms albo wymuszonym cięciem
   przed 5 s klient wysyła `audioStreamEnd`, a sesja trwa dalej. Wymuszone cięcie wypada w najcichszej ramce z ostatnich
   ok. 600 ms, czyli czasem w środku słowa. Dlatego od ok. 4,3 s fragmentu najnowszy dźwięk (do ok. 0,7 s) czeka na wybór
   miejsca cięcia. Fragment z mową krótszą niż 500 ms nie dostaje znacznika: jego tekst przychodzi z następną wypowiedzią
   albo po dłuższej ciszy. Bez znaczników tekst końcowy w ciągłej mowie przychodził nawet po ponad 200 s
   (próba na żywo z 2026-12-24, #671).
5. Przed limitem czasu (po 9 minutach albo po `goAway`) otwieramy drugą sesję i przełączamy na nią kolejne porcje.
   Stara sesja dostaje `audioStreamEnd` i oddaje pozostały tekst przed tekstem z nowej.
   Usługa nie numeruje odpowiedzi i nie odpowiada na każdy znacznik: w próbie z 2026-12-24 własnego tekstu nie dostało 16 ze 198,
   a tekst końcowy przychodził po 0,41 s (mediana), najpóźniej po 0,57 s. Dlatego każda odpowiedź (także pusta) rozlicza wszystkie
   znaczniki starsze niż 2 s oraz najstarszy z młodszych. Fragment uznany za rozliczony nie wraca do rozpoznawania
   fragmentami. W razie wątpliwości zwalniamy go za wcześnie, bo to lepsze niż powtórzenie tego samego tekstu słuchaczom.
   Wyjątek: gdy połączenie zerwie się, zanim przyjdzie jakakolwiek następna odpowiedź, ostatni fragment może się powtórzyć.
   Starą sesję zamykamy 500 ms po odpowiedzi na ostatni znacznik, ale nie wcześniej niż 2 s po przełączeniu, bo usługa
   czasem sama kończy wypowiedź tuż przed znacznikiem. Brak odpowiedzi wstrzymuje tekst nowej sesji najwyżej 5 s.
   Po zerwaniu połączenia niepotwierdzone porcje wracają razem ze swoimi znacznikami.
   Porcje z czasu łączenia czekają w buforze do 30 s; starsze wypadają, a licznik to pokazuje.
6. Gdy sesji nie da się otworzyć przez 5 s, nadawca przechodzi na rozpoznawanie fragmentami (`gemini-transcribe-1`)
   i co 30 s próbuje wrócić. Zegar tych 5 s startuje od utraty połączenia (albo od pierwszej próby), nie od początku pracy klienta;
   utrata sesji, która żyła krócej niż 5 s, nie zeruje zegara, bo seria szybkich zerwań to jedna przerwa. Sesja, w której usługa nie odpowiedziała nawet na jeden Ping, też nie zeruje zegara. Odrzucony klucz pokazuje błąd w oknie i nie jest ponawiany w pętli.
7. Klucz idzie wyłącznie w nagłówku `x-goog-api-key`. Nie trafia do adresu, logów, błędów ani stanu okna.
   Adres serwera można podmienić tylko w testach.
8. Klient WebSocket to `tungstenite` (synchroniczny, MIT/Apache-2.0) z `native-tls`, tak jak obecny klient HTTP i źródło Icecasta.

## Konsekwencje

### Pozytywne

- Rozpoznawanie trwa w czasie mówienia, więc tłumaczenie zaczyna się wcześniej.
- Kontrakt i klient WebSocket posłużą też trybowi mowa→mowa z #672.

### Negatywne / koszty

- Nowa zależność i drugi sposób rozpoznawania do utrzymania.
- Krótkie fragmenty to więcej żądań tłumaczenia i syntezy: w próbie na żywo ok. 15 żądań syntezy na minutę ciągłej mowy. Limit Tier 1
  dla `gemini-3.8-flash-lite-tts` to 100 żądań na dobę, czyli niecałe 7 minut takiej mowy.
- Według właściciela STT kosztuje około 0,38 USD za godzinę, również w czasie ciszy.
- Model dostaje cały dźwięk z mikrofonu, także śpiew i organy. Filtr działa dopiero na tekście.

### Neutralne

- Słuchacze niczego nie ustawiają. Dostają gotowy strumień.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| `gemini-4-live-translate` (mowa→mowa) jako domyślny | Około 2,2 USD za godzinę na każdy język. Osobny tryb eksperymentalny w #672. |
| Wysyłanie gotowych fragmentów przez WebSocket | Nadal czeka na koniec wypowiedzi, więc nie daje głównej korzyści. |
| `tokio-tungstenite` | Wymaga środowiska asynchronicznego, którego ten moduł nie używa. |
| Własny klient WebSocket | Ramki, maskowanie i zamykanie połączenia to ponad 50 linii łatwych do zepsucia. |

## Powiązane

- Issues: #661, #667, #670, #671, #672, #674
- Dokumentacja: [transkrypcja na żywo](https://ai.google.dev/gemini-api/docs/live-api/live-transcribe),
  [zarządzanie sesją](https://ai.google.dev/gemini-api/docs/live-api/session-management)
