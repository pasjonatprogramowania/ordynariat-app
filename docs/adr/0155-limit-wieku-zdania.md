# ADR-0155: Limit wieku zdania w potoku tłumaczenia

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** agent, do akceptacji w PR
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #959
- **Zmienia:** [ADR-0127](0127-strumieniowa-synteza-mowy-gemini.md) pkt 5 w części „najwyżej 15 s” na odtworzenie; reszta obowiązuje
- **Rozszerza:** [ADR-0121](0121-rownolegly-potok-tlumaczenia-nadawcy.md), [ADR-0132](0132-nadrabianie-opoznienia-szybszym-mowieniem.md)

## Kontekst

Potok nie wiedział, kiedy zdanie zostało powiedziane. Limit 15 s biegł dopiero od gotowego głosu, a opóźnienie
w oknie od zdjęcia zdania z kolejki. W próbie z zatorem 45 s słuchacz słyszał zdania sprzed 35–40 s, nowsze zdania
przepadały, a okno pokazywało 5–24 s.

## Decyzja

Przyjmujemy jeden limit wieku zdania: **20 s od końca mowy**.

1. Każde zdanie niesie czas końca mowy. Pochodzi z chwili nagrania: uwzględnia czekanie próbek w buforze mikrofonu
   i ciszę, po której VAD zamyka fragment.
2. Zdanie, które osiągnęło limit, wypada przed rozpoznaniem, tłumaczeniem i syntezą oraz przed odtworzeniem.
   Przed odtworzeniem do wieku doliczamy dźwięk czekający w buforze wyjścia.
3. Każde takie zdanie zwiększa licznik pominiętych i ma w dzienniku sesji powód „za stare” z nazwą etapu.
   Mowa wycofana pauzą nadal nie jest zgubą.
4. Kolejność zdań się nie zmienia (ADR-0121). Nadrabianie szybszą mową (ADR-0132) działa bez zmian poniżej limitu.
5. Opóźnienie w oknie to czas od końca mowy do pierwszego dźwięku tłumaczenia. W trybie mowa na mowę mierzymy je,
   gdy model zaczyna mówić po przerwie.
6. Ostrzeżenie „Tłumaczenie lokalne nie nadąża” zależy od opóźnienia i od zgub z ostatniej minuty, a nie od początku mszy.
   Licznik w oknie dalej pokazuje sumę od początku.

Limit 20 s leży powyżej progu ostrzeżenia (15 s), więc nadawca widzi ostrzeżenie, zanim zdania zaczną wypadać.
Jest też większy niż zwykłe opóźnienie toru lokalnego (ok. 6 s, ADR-0142) razem z pełnym buforem wyjścia (10 s).

## Konsekwencje

### Pozytywne

- Po zatorze słuchacz od razu wraca do bieżącej mowy, a przepadają zdania najstarsze.
- Nie płacimy za rozpoznanie, tłumaczenie i głos zdań, których nikt nie usłyszy.

### Negatywne / koszty

- Gdy silniki stale potrzebują ponad 20 s na zdanie, słuchacz słyszy ciszę, a nadawca ostrzeżenie i rosnący licznik.
- Po utracie strumienia online część zapasu (do 20 s dźwięku) może wypaść jako za stara.
- Opóźnienie w oknie jest większe niż dotąd, choć tłumaczenie nie zwolniło: wcześniej było zaniżone.

### Neutralne

- W trybie mowa na mowę nie ma zdań do pominięcia; zostaje limit bufora 10 s. Przy ciągłej mowie bez przerw
  opóźnienie w oknie odświeża się rzadziej.
- Finał, który usługa online oddała bez końca wypowiedzi z VAD, liczy się od ostatniej nagranej próbki.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Limit 15 s od końca mowy | Równy progowi ostrzeżenia, więc zdania wypadałyby bez uprzedzenia. |
| Mniejsze kolejki | Gubią krótkie zdania, które po awarii strumienia wracają naraz. |
| Brak limitu, samo szybsze mówienie | 25% szybsza mowa odrabia 45 s zatoru dopiero po kilku minutach. |

## Powiązane

- Issues: #959, #669, #864
