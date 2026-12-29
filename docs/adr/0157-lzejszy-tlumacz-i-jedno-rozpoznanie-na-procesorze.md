# ADR-0157: Lżejszy tłumacz przy braku pamięci i jedno rozpoznanie na procesorze

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** agent, do akceptacji w PR
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/supertonic.rs`, `apps/broadcaster/src/models.rs`, `apps/broadcaster-desktop/src-tauri/src/lib.rs`, issue #970
- **Zmienia:** punkt 1 z [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md) dla procesora oraz progi RAM i zasadę pobierania z [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md)
- **Uzupełnia:** [ADR-0142](0142-wiekszy-tlumacz-na-karcie.md)

## Kontekst

Bez karty graficznej tryb lokalny działa na granicy. Pomiar z #970 na prawdziwej mszy (Ryzen 7 6800H ograniczony do 4 rdzeni, od końca zdania do polskiego głosu): mediana 9,9–16,6 s i 3,4 GB RAM. Z jednym rozpoznaniem, tłumaczem Q4_K_M i liczbą wątków równą liczbie rdzeni: 5,8–5,9 s i 2,6 GB. Udziału samej liczby wątków nie zmierzono.

- Program wysyłał ten sam dźwięk dwa razy: raz po język, raz po tekst.
- Wątki liczono z wątków procesora, a nie z rdzeni, choć trzy silniki pracują naraz.
- Start wymagał 4,5 GB wolnego RAM-u. Komputer z 8 GB zwykle tyle nie ma.

`whisper-server` b5907 oddaje w `verbose_json` pole `language_probabilities` także przy ustalonym języku, o ile żądanie nie ma `no_language_probabilities` (sprawdzone w kodzie `examples/server/server.cpp`).

Jakości Hy-MT2 1,8B Q4_K_M **nie potwierdził test na ślepo**, którego wymaga ADR-0142.

## Decyzja

1. **Na procesorze jest jedno rozpoznanie.** Program od razu pyta o tekst w języku mszy i bierze szanse języków z tej samej odpowiedzi. Drugi raz pyta tylko wtedy, gdy reguła z ADR-0145 wskaże inny język. Na karcie nic się nie zmienia.
2. **Rozpoznawanie i głos na procesorze mają najwyżej tyle wątków, ile jest rdzeni fizycznych**, i nie więcej niż 8. Na Macu liczą się rdzenie szybkie. Gdy system nie poda liczby rdzeni, zostaje liczba wątków procesora. `llama-server` już sam bierze rdzenie fizyczne.
3. **Próg RAM-u to suma modeli liczonych na procesorze i 500 MB zapasu**: rozpoznawanie 700 MB, głos 650 MB, tłumacz Q8 2300 MB albo Q4_K_M 1550 MB. Pełny zestaw rusza od 4,1 GB wolnego RAM-u, lżejszy od 3,3 GB.
4. **Tłumacz Q4_K_M działa tylko wtedy, gdy Q8 się nie mieści**, czyli tam, gdzie program odmówiłby startu. Dotyczy to także Maca z 8 GB. Okno mówi o tym przy liście modeli, a dziennik sesji ma zdarzenie `light_translator`. Gdy i lżejszy zestaw się nie mieści, program odmawia i radzi tryb online.
5. **Plik Q4_K_M (1,1 GB) pobiera się tylko tam, gdzie może się przydać**: gdy do progu pełnego zestawu brakuje pamięci albo zostaje mniej niż 2 GB zapasu. Zapas jest po to, żeby brak pliku nie wyszedł dopiero przed mszą.

## Konsekwencje

### Pozytywne

- Na 4 rdzeniach samo rozpoznanie 7 s mowy trwa 1,42 s zamiast 2,03 s.
- Komputer z 3,3–4,1 GB wolnego RAM-u uruchomi tryb lokalny zamiast odmówić.

### Negatywne / koszty

- Zdanie w innym języku niż msza trwa na procesorze dłużej niż dotąd, bo pierwszy tekst idzie do kosza.
- Tłumaczenie na lżejszym zestawie może być gorsze. Przed użyciem Q4_K_M w innych przypadkach trzeba testu na ślepo.
- Komputer bez karty, który ma podczas pobierania mniej niż 6,1 GB wolnego RAM-u, pobiera o 1,1 GB więcej.
- Progi pochodzą z pomiaru na Windows. Na Macu ich nie zmierzono.

### Neutralne

- Na 2 rdzeniach żaden zestaw nie nadąża (19 s i rośnie). Tam zostaje tryb online.
- Próby 40 minut na 4 rdzeniach nie powtórzono.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Q4_K_M na każdym komputerze bez karty | Szybszy, ale jakość nie jest sprawdzona (ADR-0142). |
| Pobieranie Q4_K_M wszędzie | 1,1 GB więcej na komputerach, które go nie użyją. |
| Whisper small Q8 | Zysk 0,2 GB RAM-u i podobny czas; inny tekst w 1 z 6 fragmentów. |

## Powiązane

- Issues: #970, #969, #959, #968
