# ADR-0129: Qwen 3.8 Omni Flash przez OpenRouter jako tryb mowa na mowę

- **Status:** Proponowany
- **Data:** 2026-12-24
- **Decydenci:** właściciel (wybór po pomiarze), agent (sposób prowadzenia sesji, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #672
- **Rozszerza:** [ADR-0128](0128-mowa-na-mowe-przez-openrouter.md) (punkt 3: wybór modelu po pomiarze)

## Kontekst

W pomiarze z 2026-12-24 na 4 minutach kazania `qwen/qwen3.8-omni-flash-realtime` nie zgubił żadnego z 24 fragmentów.
Mediana od końca wypowiedzi do głosu wyniosła 1,2 s, a koszt 1,17 USD za godzinę. Koszt minuty rósł z długością sesji,
bo model dostaje całą dotychczasową rozmowę. Był to jeden przebieg, bez śpiewu i organów.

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

## Rekomendacja

1. Domyślnie Qwen: nic nie zgubił, był najtańszy z dobrych modeli w OpenRouter i odpowiada zasadzie z ADR-0128.
2. Zapas: Inworld bezpośrednio. Miał najlepszy wynik i najniższy szacowany koszt, ale wymaga osobnego klucza.
3. Gemini zostaje tylko do wyboru ręcznego. Fish, ElevenLabs i Muse nie trafiają do aplikacji.
4. Ostateczne potwierdzenie po 15-minutowej próbie w aplikacji, ze śpiewem i organami.

## Decyzja

Przyjmujemy ten model jako tryb „Mowa na mowę (OpenRouter)” i ustawiamy go jako domyślny dla nowych instalacji.
Zapisane ustawienia się nie zmieniają.

1. Koniec wypowiedzi wyznacza nasz detektor mowy, a nie usługa. Wypowiedź dłuższa niż 9 s dzielimy.
2. Naraz trwa jedna odpowiedź. Gdy usługa nie zacznie jej w 2,5 s, prosimy ponownie, najwyżej dwa razy.
3. Sesję odnawiamy co 4 minuty między wypowiedziami. To ogranicza koszt i omija limit 30 minut.
4. Awaria nie przełącza na inny model ani dostawcę. Nadawca ponawia połączenie, nadaje ciszę i pokazuje błąd.
5. Klucz OpenRouter idzie wyłącznie w nagłówku. Przed startem okno pokazuje koszt i wymaga potwierdzenia.

## Konsekwencje

### Pozytywne

- Jeden klucz i jedno połączenie zamiast trzech kroków.

### Negatywne / koszty

- Interfejs OpenRouter Realtime jest w wersji alfa i może się zmienić.
- Po odnowieniu model nie pamięta wcześniejszych zdań.
- Zachowanie przy śpiewie i organach wymaga próby na żywo.

### Neutralne

- Tryb Gemini mowa na mowę (ADR-0124) zostaje do wyboru.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| GPT-Realtime 2.1 mini | Podobna jakość, wyższy koszt (1,82 USD/h). |
| Fish Realtime-1 mini | Zgubił 4 z 24 fragmentów. |
| ElevenLabs v1 Max, Muse | Zgubiły 10 i 20 z 24 fragmentów. |
| Seamless M4T v2 jako jedyny tryb | Wymaga karty NVIDIA. Jest domyślny w trybie lokalnym (ADR-0130). |

## Powiązane

- Issues: #672
- Dokumentacja: [OpenRouter Realtime](https://openrouter.ai/docs/guides/overview/multimodal/realtime.md) (odczyt 2026-12-24)
