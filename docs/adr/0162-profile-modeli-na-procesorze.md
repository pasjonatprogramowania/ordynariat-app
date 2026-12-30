# ADR-0162: Dobór modeli na procesorze według rdzeni, RAM-u i próby komputera

- **Status:** Proponowany
- **Data:** 2026-12-30
- **Decydenci:** właściciel produktu (kierunek i jakość głosu, rozmowa 2026-12-30), agent; akceptacja w PR
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/supertonic.rs`, `apps/broadcaster/src/computer_check.rs`, `apps/broadcaster-desktop/src-tauri/src/lib.rs`, `apps/broadcaster-desktop/src-tauri/src/broadcast/computer_check.rs`, issue #1004
- **Zmienia:** punkty 4 i 5 z [ADR-0157](0157-lzejszy-tlumacz-i-jedno-rozpoznanie-na-procesorze.md)
- **Uzupełnia:** [ADR-0160](0160-cohere-nano-na-procesorze.md)

## Kontekst

O modelach na procesorze decydował tylko wolny RAM. Komputer z 4 rdzeniami i dużym RAM-em dostawał pełnego tłumacza i mówił później niż musiał. Głos miał stałą liczbę kroków.

Najczęstsze komputery według ankiety Steam: Windows 8 rdzeni (29%), 6 (28%), 4 (12%), 2 (3%); Mac 10 rdzeni (36%) i 8 (33%). RAM: 16 GB 41%, 32 GB 37%, 8 GB 7%.

## Decyzja

1. **Trzy profile procesora, od najcięższego:**

   | Profil | Rdzenie fizyczne | Tłumacz | Głos |
   | --- | --- | --- | --- |
   | Pełny | 8 i więcej | Hy-MT2 Q8 | 8 kroków |
   | Lekki | 6–7 | Hy-MT2 Q4_K_M | 8 kroków |
   | Najlżejszy | do 5 albo nieznane | Hy-MT2 Q4_K_M | 5 kroków |

   Mowę zawsze rozpoznaje Cohere Nano. Na Macu liczą się rdzenie szybkie.

2. **RAM decyduje, co wolno uruchomić, rdzenie, co z tego wybrać.** Progi z ADR-0157 zostają: 4,1 GB wolnego RAM-u na pełnego tłumacza, 3,3 GB na lżejszego, poniżej odmowa i rada trybu online. Mało RAM-u wymusza lżejszego tłumacza w każdym profilu. Liczba rdzeni nigdy nie zatrzymuje programu.
3. **Etapy na karcie się nie zmieniają.** Profil dotyczy tylko tego, co liczy procesor.
4. **„Sprawdź komputer” poprawia tabelę.** Gdy komputer nie nadąża albo jest na granicy, próba powtarza się z lżejszym profilem, aż nadąży albo lżej się nie da. Program zapamiętuje ostatni profil i z nim uruchamia silniki. Zapamiętany profil może być tylko lżejszy niż z tabeli. Następna próba zaczyna znowu od tabeli.
5. **W trakcie mszy modele się nie zmieniają.** Zmienia się tylko głos: zdanie, które czekało w kolejce, ma 5 kroków zamiast 8, żeby zaległość malała.
6. **Nigdy mniej niż 5 kroków.** Właściciel ocenił próbki: 3 kroki złe, 4 słabe, od 5 dobre.
7. **Nie dzielimy wątków między silniki.** Każdy podział był wolniejszy niż oddanie wszystkim wszystkich rdzeni.
8. **Plik lżejszego tłumacza (1,1 GB) pobiera się tam, gdzie wybiera go profil** albo może zabraknąć RAM-u. Gdy pliku jeszcze nie ma, a pełny mieści się w RAM-ie, rusza pełny.
9. Okno mówi, że tłumaczy lżejszy model, a dziennik sesji zapisuje tłumacza i jakość głosu w polu `cpu_models`.

## Pomiary (2026-12-30)

Ryzen 7 6800H, proces ograniczony do podanej liczby rdzeni, bez karty. Cały tor na 4 minutach prawdziwej mszy, 47 zdań. Czas od końca zdania do polskiego głosu. Żaden przebieg nie zgubił zdania.

| Rdzenie | Tłumacz | Kroki głosu | Mediana | 95% zdań | Najgorsze | RAM |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | Q4_K_M | 5 | 4,4 s | 8,3 s | 9,2 s | 2,1 GB |
| 4 | Q4_K_M | 5 | 2,8 s | 6,4 s | 7,4 s | 2,1 GB |
| 4 | Q4_K_M | 8 | 3,2 s | 7,1 s | 8,5 s | 2,1 GB |
| 4 | Q8 | 5 | 3,7 s | 7,8 s | 9,0 s | 2,9 GB |
| 6 | Q4_K_M | 5 | 2,6 s | 6,1 s | 6,7 s | 2,1 GB |
| 6 | Q8 | 5 | 3,4 s | 7,1 s | 8,5 s | 2,9 GB |
| 6 | Q8 | 8 | 3,8 s | 8,0 s | 9,1 s | 2,9 GB |
| 8 | Q4_K_M | 8 | 2,9 s | 7,0 s | 8,0 s | 2,1 GB |
| 8 | Q8 | 5 | 3,5 s | 6,9 s | 8,6 s | 2,9 GB |
| 8 | Q8 | 8 | 3,7 s | 8,4 s | 9,2 s | 2,9 GB |

Podział wątków między rozpoznawanie, tłumacza i głos zamiast wszystkich dla każdego: na 2 rdzeniach 5,1 s zamiast 4,4 s, na 4 rdzeniach 3,1–3,5 s zamiast 2,8 s, na 6 rdzeniach 4,4 s zamiast 3,8 s, na 8 rdzeniach 4,1 s zamiast 3,7 s.

DRUGI_FRAGMENT

## Konsekwencje

### Pozytywne

- Komputer z 4 rdzeniami mówi szybciej i zajmuje o 0,7 GB mniej RAM-u.
- Nieznany albo stary procesor też dostaje zestaw, a próba komputera poprawia tabelę na jego własnym pomiarze.

### Negatywne / koszty

- Komputer do 7 rdzeni pobiera dodatkowo 1,1 GB. Plik pełnego tłumacza zostaje jako zapas.
- Próba na słabym komputerze trwa do trzech razy dłużej.
- Pomiary są z jednego procesora z wyłączonymi rdzeniami. Stary komputer z tą samą liczbą rdzeni jest wolniejszy; od tego jest próba komputera. Na Macu ani na prawdziwym słabym komputerze nie mierzono.

### Neutralne

- Kto ma kartę graficzną, nie zobaczy różnicy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Profile na nazwy procesorów | Lista stale by się starzała, a liczba rdzeni i próba dają to samo. |
| Sam pomiar, bez tabeli | Pierwsza msza na nowym komputerze ruszałaby bez wyboru. |
| Zmiana modeli w trakcie mszy | Wczytywanie trwa kilka sekund i zabiera RAM właśnie wtedy, gdy go brakuje. |
| Stały podział wątków | Wolniejszy w każdym pomiarze. |

## Powiązane

- Issue #1004, #970
