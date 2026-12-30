# ADR-0158: Tłumacz na zintegrowanej grafice AMD i Intel (próba)

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** agent, do akceptacji w PR
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/models.rs`, `apps/broadcaster-desktop` (ustawienia i okno), issue #972
- **Zmienia:** punkt 8 z [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md) dla grafiki zintegrowanej; osobne karty AMD i Intel nadal traktujemy jak brak karty
- **Uzupełnia:** [ADR-0157](0157-lzejszy-tlumacz-i-jedno-rozpoznanie-na-procesorze.md)

## Kontekst

Program widzi tylko karty NVIDIA i Apple. Na laptopie bez osobnej karty wszystko liczy procesor.

`llama-server` dla Windows i Linuksa to wersja Vulkan, więc umie liczyć na zintegrowanej grafice. Pomiar z #972 (Radeon 680M, sam tłumacz, mediana z 12 zdań): Q8 0,94 s na grafice, 1,58 s na 4 rdzeniach. Proces zajmował 2,6 GB RAM-u.

W chwili decyzji nie zmierzono całego toru (wynik jest w sekcji „Pomiar po wdrożeniu”) ani żadnej grafiki Intel. Starsza grafika może być wolniejsza od procesora. Próba komputera, która to rozstrzygnie (#971), jeszcze nie istnieje.

Polecenie `llama-server --list-devices` w wersji b13581 (sprawdzone w `common/arg.cpp` i uruchomione raz) wypisuje:

```
Available devices:
  Vulkan0: NVIDIA GeForce RTX 3070 Ti Laptop GPU (8017 MiB, 7249 MiB free)
  Vulkan1: AMD Radeon(TM) Graphics (16226 MiB, 15415 MiB free)
```

Nie podaje rodzaju karty. Dla grafiki zintegrowanej „wolna pamięć” to zwykły RAM widziany przez sterownik, a nie to, co naprawdę jest wolne.

## Decyzja

1. **Przełącznik „Użyj zintegrowanej grafiki do tłumaczenia (próba)”** w ustawieniach (`integrated_gpu`), domyślnie wyłączony. Wyłączony nie uruchamia żadnego nowego kroku. Próba z #971 będzie mogła ustawiać to samo pole.
2. **Kolejność wykrywania:** Apple, NVIDIA, a dopiero gdy ich nie ma, `--list-devices`. Program pyta tylko wtedy, gdy silnik tłumacza jest już na dysku, i czeka najwyżej 10 s. Brak odpowiedzi, nieznana odpowiedź albo karta NVIDIA na liście (sterownik z błędem) znaczą to co dziś: brak karty.
3. **Grafikę zintegrowaną rozpoznajemy po nazwie** z zamkniętej listy (np. „AMD Radeon Graphics”, „AMD Radeon 780M”, „Intel UHD Graphics”, „Intel Iris Xe Graphics”). Nazwa spoza listy znaczy brak karty.
4. **Na grafikę idzie tylko tłumacz** (mały Hy-MT2 Q8, `-ngl 99 --device VulkanN`). Rozpoznawanie i głos liczy procesor.
5. **Pamięć liczymy z wolnego RAM-u:** tłumacz 2700 MB, a obok niego modele na procesorze i zapas z ADR-0157, razem ok. 4,5 GB. Gdy tyle nie ma albo ilość jest nieznana, wszystko liczy procesor.
6. **Błąd sterownika wraca na procesor.** W trakcie transmisji robi to istniejący plan wznowienia: jedna próba na grafice, potem procesor. Gdy silniki nie wstaną na grafice już przy starcie, program od razu uruchamia zestaw na procesorze.

## Konsekwencje

### Pozytywne

- Procesor jest wolny dla rozpoznawania mowy i głosu.
- Bez włączenia przełącznika nic się nie zmienia.

### Negatywne / koszty

- Użytkownik musi sam sprawdzić, czy na jego komputerze jest szybciej, dopóki nie powstanie #971.
- Pierwszy start po instalacji liczy na procesorze, bo silnika nie ma jeszcze na dysku.
- Listę nazw trzeba uzupełniać przy nowych układach.
- Z włączonym przełącznikiem sprawdzenie karty trwa kilka sekund dłużej.
- Nieudany start na grafice wydłuża uruchomienie o czas czekania na silnik, najwyżej 60 s.

### Neutralne

- Pomiar na grafice Intel zostaje do zrobienia w #972: nie mamy takiego komputera.

## Pomiar po wdrożeniu (2026-12-30)

Cały tor, 15 minut prawdziwej mszy od 27:00, Ryzen 7 6800H ograniczony do 4 rdzeni, karta NVIDIA ukryta. Tłumacz Hy-MT2 Q8.

| Tłumacz liczy | Mediana | 95% zdań do | Najgorsze | Sam tłumacz, mediana | Pamięć fizyczna (prywatna) |
| --- | --- | --- | --- | --- | --- |
| zintegrowana Radeon 680M | 6,7 s | 11,9 s | 14,6 s | 1,1 s | 4,1 GB (4,8 GB) |
| procesor | 7,3 s | 14,0 s | 18,0 s | 1,8 s | 3,7 GB (4,4 GB) |

W obu przebiegach zagrały wszystkie 142 zdania. Inne programy zajmowały średnio 23% procesora w pierwszym i 19% w drugim,
więc bezwzględne czasy są zawyżone. Zysk jest mały, dlatego przełącznik zostaje domyślnie wyłączony.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Włączyć od razu wszędzie | Bez próby komputera starsza grafika mogłaby spowolnić mszę. |
| Rozpoznawać po ilości pamięci | Zintegrowana grafika podaje 16 GB, więcej niż wiele osobnych kart. |
| Pytać system o rodzaj karty (DXGI, Vulkan) | Osobny kod na każdy system, a numer urządzenia i tak musi pochodzić z `llama-server`. |
| Lżejszy tłumacz Q4_K_M na grafice | W chwili decyzji jego jakości nie sprawdzono. Test na ślepo z ADR-0157 nie wykrył różnicy; zmiana wymaga nowego ADR. |

## Powiązane

- Issues: #972, #971, #968, #970
