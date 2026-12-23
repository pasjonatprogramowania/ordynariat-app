# ADR-0124: Eksperymentalne tłumaczenie mowa na mowę (Gemini Live Translate)

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** właściciel (tryb dodatkowy z opisem kosztu, #672), agent (granice i zachowanie przy awarii, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #672
- **Rozszerza:** [ADR-0123](0123-strumieniowe-stt-gemini-live.md) (wspólny klient WebSocket)

## Kontekst

Zwykły tryb online czeka na koniec zdania, a potem rozpoznaje, tłumaczy i czyta tekst. `gemini-4-live-translate`
robi to jednym modelem w trakcie mówienia. W pomiarze właściciela z 2026-12-21 pierwszy dźwięk pojawił się po 1,67 s
od początku mowy. Kosztuje to jednak około 2,2 USD za godzinę na każdy język, także w czasie ciszy, a nadawca traci kontrolę
nad tekstem pośrednim.

## Decyzja

1. Dodajemy osobny tryb tłumaczenia „Mowa na mowę (eksperymentalne)”. Domyślnie jest wyłączony, a zapisane
   ustawienia nikogo do niego nie przenoszą.
2. Jedna sesja obsługuje jeden język. Pierwsza wersja nadaje jeden język naraz, tak jak pozostałe tryby.
3. Dźwięk z mikrofonu (PCM16, 16 kHz) idzie do modelu ciągle. Odpowiedź (PCM16, 24 kHz) trafia do tego samego
   wyjścia co pozostałe tryby: przeliczenie częstotliwości, MP3, serwer albo tunel.
4. Gdy model milczy, wyjście dostaje ciszę, żeby strumień słuchaczy się nie zerwał. Zaległy dźwięk ponad 10 s wypada,
   a licznik w oknie to pokazuje.
5. Sesję odnawiamy przed limitem czasu tak samo jak w ADR-0123.
6. Awaria nie przełącza na inny tryb: to inny koszt i inny głos. Nadawca ponawia połączenie z rosnącym odstępem,
   nadaje ciszę i pokazuje błąd w oknie. Odrzuconego klucza nie ponawia.
7. Głos: używamy jednego z gotowych głosów modelu. Bez tego ustawienia model naśladuje głos mówcy, a na to potrzebna
   jest zgoda osoby, której głos jest naśladowany. Naśladowania nie udostępniamy.
8. Przed startem okno pokazuje koszt za godzinę i wymaga potwierdzenia. Klucz jest ten sam i w tym samym miejscu co w ADR-0123.
9. Tekst wejściowy i wyjściowy służy tylko do podglądu w oknie. Nie trafia do logów ani plików.

## Konsekwencje

### Pozytywne

- Krótsze opóźnienie niż przy tłumaczeniu zdanie po zdaniu.
- Jeden klucz i ten sam klient WebSocket co w ADR-0123.

### Negatywne / koszty

- Około pięciu razy drożej niż rozpoznawanie z ADR-0123.
- `transcript_filter` nie działa, bo nie ma etapu tekstu. Model może „tłumaczyć” śpiew albo organy.
- Model jest eksperymentalny i dostawca może go zmienić lub wycofać.

### Neutralne

- Słuchacze niczego nie ustawiają.

## Do sprawdzenia przez właściciela przed użyciem na mszy

Wymaga prawdziwego klucza: śpiew, organy i cisza na nagraniu mszy, godzina pracy bez dziur, rzeczywisty koszt.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tryb domyślny zamiast ADR-0123 | Koszt i brak filtra tekstu |
| Automatyczne przejście na zwykły tryb przy awarii | Zmienia głos i sposób działania w trakcie mszy bez wiedzy operatora |
| Kilka języków naraz | Koszt rośnie z każdym językiem; najpierw próba na jednym |
| Naśladowanie głosu mówcy | Wymaga zgody na użycie głosu |

## Źródła

- https://ai.google.dev/gemini-api/docs/live-api/live-translate
- https://ai.google.dev/gemini-api/docs/live-api/session-management
- Pomiar właściciela z 2026-12-21 w issue #672
