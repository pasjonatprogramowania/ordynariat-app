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
| Seamless M4T v2 lokalnie | Licencja zabrania użytku komercyjnego. |

## Powiązane

- Issues: #672
- Dokumentacja: [OpenRouter Realtime](https://openrouter.ai/docs/guides/overview/multimodal/realtime.md) (odczyt 2026-12-24)
