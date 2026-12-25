# ADR-0129: GPT-Realtime 2.1 mini przez OpenRouter jako tryb mowa na mowę

- **Status:** Proponowany
- **Data:** 2026-12-24
- **Decydenci:** właściciel (wybór po pomiarze), agent (sposób prowadzenia sesji, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #672
- **Rozszerza:** [ADR-0128](0128-mowa-na-mowe-przez-openrouter.md) (punkt 3: wybór modelu po pomiarze)

## Kontekst

Porównaliśmy modele mowa na mowę na 4 minutach kazania. Najtańszy dobry model w OpenRouter, Qwen 3.8 Omni Flash, przeszedł ten
pomiar bez zgubionych fragmentów. W dłuższej próbie przez nasz tor nadawania filtr treści jego dostawcy zablokował jednak kazanie
bożonarodzeniowe i zamknął rozmowę. Dlatego wybieramy następny model z listy.

## Wyniki pomiaru

Ten sam 4-minutowy fragment kazania po francusku, podzielony na 24 fragmenty, nadawany w czasie rzeczywistym, jeden przebieg
na model. Mowę wyjściową spisał jeden model Whisper, a wynik porównano z tym samym, zamrożonym tłumaczeniem wzorcowym.
Kontrola miary: drugie, niezależne tłumaczenie dało 0 błędów, a tekst przesunięty w czasie 87,5 na 100.

| Model | Zgubione | Słabsze | Dodane lub zniekształcone | Opóźnienie | Koszt 1 h |
| --- | --- | --- | --- | --- | --- |
| Inworld bezpośrednio (TTS-2, gpt-4o-mini) | 0 | 1 | 1 | 5,9 s | ok. 0,46 USD (szacunek z cennika) |
| Qwen 3.8 Omni Flash Realtime | 0 | 3 | 2 | 6,1 s | 1,17 USD |
| GPT-Realtime 2.1 mini | 0 | 2 | 2 | 6,6 s | 1,82 USD |
| Seamless M4T v2 large, lokalnie | 0 | 3 | 2 | 6,3 s | bez opłat za usługę |
| Fish Realtime-1 mini | 4 | 0 | 0 | 6,8 s | 1,19 USD |
| ElevenLabs Realtime v1 Max | 10 | 4 | 1 | 8,6 s | od 4,9 USD |
| Muse Realtime Voice 1.0 | 20 | 4 | 0 | brak | 1,20 USD |

Opóźnienie to mediana od początku francuskiego fragmentu do początku jego tłumaczenia.

- **Polski:** wszystkie modele mówiły po polsku, tylko Muse częściowo w innym języku. `inworld-stt-1.5-realtime` zwraca sam
  tekst, więc nie jest modelem mowa na mowę.
- **Gemini Live Translate:** osobne, wcześniejsze nagranie, 200 s tego kazania. Bez zgubionych fragmentów, ale z opóźnieniem 11,6 s.
  Koszt ok. 2,2 USD za godzinę.
- **Muse** przerywa własną odpowiedź, gdy mówca mówi dalej.
- **Lokalnie:** Seamless v2 zajął 3,6 GB pamięci karty RTX 3070 Ti 8 GB. Mniejszy Seamless medium wypadł gorzej. Fish się
  nie zmieści, bo sam model językowy waży 72 GB.
- **Pewność:** różnice 1–2 fragmentów w czołówce mogą być przypadkiem. Nie sprawdzono śpiewu, organów ani naturalności głosu.

## Próba przez tor nadawania

Ten sam 345-sekundowy fragment mszy, od mikrofonu do strumienia słuchacza, 2026-12-24.

| Model | Zerwania | Utracony dźwięk | Uwagi |
| --- | --- | --- | --- |
| Qwen 3.8 Omni Flash Realtime | 2 | ok. 1 s, a głos milczał 13 s | `content_filter` od Alibaba, powtórzone w drugiej próbie w tym samym miejscu |
| GPT-Realtime 2.1 mini | 0 | 0 s | przeszedł ten sam fragment i odnowienie sesji; 0,19 USD, czyli ok. 2 USD za godzinę |

W OpenRouter model Qwen ma tylko jednego dostawcę, Alibaba, więc nie da się wybrać innego filtra. Filtra nie obchodzimy.

### Powtórka dla Qwen, 2026-12-25

| Fragment mszy | Wynik |
| --- | --- |
| Kazanie, ten sam początek co wcześniej | znów zerwanie w tym samym miejscu (84. sekunda) |
| 15 minut ze środka: modlitwa wiernych, organy, modlitwa eucharystyczna | zerwanie w 377. sekundzie, podczas organów, ok. 4,5 s bez połączenia; przyczyny usługa nie podała |

Przy śpiewie Qwen czytał też słuchaczom własny opis, np. „Śpiew liturgiczny w języku łacińskim”.
Nie znaleźliśmy udokumentowanego wyłącznika filtra. **Właściciel wykreślił Qwen 3.8 Omni Flash Realtime z puli modeli**:
aplikacja służy wydarzeniom religijnym, więc model musi na nich działać bez przerw.

## Próba na 40 minutach mszy, 2026-12-25

Czytanie, kazanie, łacińskie Credo, modlitwa wiernych, organy i modlitwa eucharystyczna, przez nasz tor nadawania.
Oceniono 160 zdań mówionych. Średnie opóźnienie liczymy od początku francuskiego zdania do początku polskiego.

| Model | Czas próby | Dobre | Słabsze | Brak | Średnie opóźnienie | Koszt 1 h |
| --- | --- | --- | --- | --- | --- | --- |
| GPT-Realtime 2.1 mini | 40 min | 125 | 23 | 12 | 7,2 s | ok. 1,40 USD |
| Microsoft Realtime Flash 1 (podgląd) | 15 min | 42 z 56 | 6 | 8 | 5,9 s | ok. 1,7 USD |

- GPT na tych samych 56 zdaniach co Microsoft: 47 dobrych, 5 słabszych, 4 brak, średnio 6,3 s.
- **GPT też raz trafił na filtr treści**, przy liście świętych w modlitwie eucharystycznej. Połączył się sam po 5 s i stracił 2,8 s dźwięku.
- **Łacińskie Credo:** GPT przetłumaczył je częściowo, a w środku zgubił wątek i mówił zdania, których nie śpiewano.
- **Microsoft** powtórzył przy Credo 29 razy jedno wymyślone zdanie. Nie trafia do aplikacji.
- Wtrącenia modelu („daj mi chwilę”) są wycinane po znaczniku `commentary`. W tej próbie nie było żadnego.

## Rekomendacja

1. Domyślnie GPT-Realtime 2.1 mini: nic nie zgubił i przeszedł próbę bez zerwania. Jest droższy od Qwen, ale działa na kazaniu.
2. Zapas: Inworld bezpośrednio. Miał najlepszy wynik i najniższy szacowany koszt, ale wymaga osobnego klucza.
3. Gemini zostaje tylko do wyboru ręcznego. Qwen, Fish, ElevenLabs i Muse nie trafiają do aplikacji.
4. Próba ze śpiewem i organami potwierdziła wybór. Podczas śpiewu po łacinie nadawca powinien wstrzymać tłumaczenie.

## Decyzja

Przyjmujemy `openai/gpt-realtime-2.1-mini` jako tryb „Mowa na mowę (OpenRouter)” i ustawiamy go jako domyślny dla nowych instalacji.
Zapisane ustawienia się nie zmieniają.

1. Koniec wypowiedzi wyznacza nasz detektor mowy, a nie usługa. Wypowiedź dłuższa niż 9 s dzielimy.
2. Naraz trwa jedna odpowiedź. Gdy usługa nie zacznie jej w 4 s, łączymy się na nowo i wysyłamy fragment jeszcze raz.
3. Sesję odnawiamy co 4 minuty między wypowiedziami. To ogranicza koszt i omija limit 30 minut.
4. Awaria nie przełącza na inny model ani dostawcę. Nadawca ponawia połączenie, nadaje ciszę i pokazuje błąd.
5. Gdy filtr treści odrzuci fragment, pomijamy go, liczymy jako utracony i łączymy się od razu. Nie wysyłamy go ponownie.
6. Klucz OpenRouter idzie wyłącznie w nagłówku. Przed startem okno pokazuje koszt i wymaga potwierdzenia.

## Konsekwencje

### Pozytywne

- Jeden klucz i jedno połączenie zamiast trzech kroków.

### Negatywne / koszty

- Interfejs OpenRouter Realtime jest w wersji alfa i może się zmienić.
- Filtr treści dostawcy może zablokować fragment także w tym modelu. Próba trwała niecałe 6 minut.
- Po odnowieniu model nie pamięta wcześniejszych zdań.
- Zachowanie przy śpiewie i organach wymaga próby na żywo.

### Neutralne

- Tryb Gemini mowa na mowę (ADR-0124) zostaje do wyboru.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Qwen 3.8 Omni Flash Realtime | Wykreślony z puli. Tańszy (1,17 USD/h), ale filtr treści dostawcy przerywa kazanie, a przy śpiewie model mówi od siebie. |
| Fish Realtime-1 mini | Zgubił 4 z 24 fragmentów. |
| ElevenLabs v1 Max, Muse | Zgubiły 10 i 20 z 24 fragmentów. |
| Seamless M4T v2 jako jedyny tryb | Wymaga karty NVIDIA i gubi co czwarte zdanie na długiej mszy (ADR-0130). |

## Powiązane

- Issues: #672
- Dokumentacja: [OpenRouter Realtime](https://openrouter.ai/docs/guides/overview/multimodal/realtime.md) (odczyt 2026-12-24)
