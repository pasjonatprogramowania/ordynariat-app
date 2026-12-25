# ADR-0134: Tryb lokalny bez karty graficznej i na małej karcie

- **Status:** Zatwierdzony
- **Data:** 2026-12-25
- **Decydenci:** właściciel (cel: tryb lokalny ma działać bez karty i na słabszej karcie), agent (sposób wdrożenia, zaakceptowany 2026-12-25)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issues #864, #867
- **Rozszerza:** [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md), [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md)

## Kontekst

Tryb lokalny wymaga dziś karty NVIDIA i ok. 5,5 GB wolnej pamięci karty. Bez niej aplikacja odmawia startu.
W próbie z 2026-12-25 po niecałych 5 minutach zabrakło pamięci karty, bo zajmowały ją też inne programy. Rozpoznawanie mowy padło, nikt go nie uruchomił i słuchacz miałby ciszę do końca mszy.
Samo przeniesienie tych samych modeli do pamięci RAM nie wystarczy. Mediana czasu na jedną wypowiedź (Ryzen 7 6800H, RTX 3070 Ti 8 GB):

| Model | Karta | Procesor | Pamięć karty po starcie |
| --- | --- | --- | --- |
| Whisper turbo | 0,17 s | 13,1 s (4,6 s z krótszym oknem) | 1,0 GB |
| Whisper small | — | 1,9 s (0,7 s z krótszym oknem) | — |
| Hy-MT2 1,8B | 0,22 s | 1,3 s | 2,1 GB |
| Chatterbox | 0,70 s | 11,6 s | 1,9 GB |

Whisper turbo i Chatterbox są na procesorze za wolne: wypowiedź pada średnio co kilka sekund.

Próby na żywo z 2026-12-25 (po 2 min homilii, 23 wypowiedzi, bez błędów i bez zgubionych wypowiedzi), mediana na wypowiedź:

| Układ | Rozpoznawanie | Tłumaczenie | Głos |
| --- | --- | --- | --- |
| Tłumaczenie na procesorze | 0,3 s | 1,6 s | 0,8 s |
| Wszystko na procesorze | 0,8 s | 1,9 s | 1,8 s |

W próbie z celowo zabijanymi silnikami rozpoznawanie wróciło po 3,4 s na kartę, a za drugim razem po 4,8 s na procesor.

## Decyzja

1. Przy starcie silników aplikacja sprawdza wolną pamięć karty i sama wybiera, co gdzie liczyć. Użytkownik niczego nie ustawia.
   Zostawia 1 GB zapasu, bo modele dobierają pamięć w trakcie pracy, a inne programy też jej używają.
2. Kolejność zajmowania karty: rozpoznawanie mowy, głos, tłumaczenie. Tłumacz jest ostatni, bo na procesorze traci najmniej.
3. Co nie mieści się na karcie, liczy procesor:
   - rozpoznawanie: Whisper small z oknem 10 s (najdłuższa wypowiedź ma 9,5 s),
   - tłumaczenie: ten sam Hy-MT2 1,8B,
   - głos: Supertonic 3 (ONNX, ok. 400 MB) w procesie nadawcy, przez `tract-onnx`, który już liczy filtr szumu.
   Modele na procesorze trzymają RAM przez całą transmisję. Gdy wolnego RAM-u jest za mało, start kończy się komunikatem, ile go brakuje.
4. Aplikacja pobiera wszystkie modele, także te na procesor (dodatkowo ok. 0,9 GB). Wolna pamięć karty zmienia się między uruchomieniami, a brak pliku tuż przed mszą byłby gorszy.
5. Gdy serwer rozpoznawania albo tłumaczenia padnie w trakcie transmisji, nadawca sam uruchamia go ponownie i powtarza wypowiedź, na której padł.
   Raz próbuje na karcie, jeśli jest na niej miejsce z zapasem. Potem zostaje przy procesorze.
   To samo robi z serwerem, który działa, ale się zawiesił albo dwa razy z rzędu zwrócił błąd.
6. Gdy zawiedzie głos z karty, zdanie mówi Supertonic. Po dwóch błędach z rzędu mówi już do końca transmisji.
7. Okno pokazuje, co policzy karta, a co procesor, i mówi o przeniesieniu w trakcie transmisji.
8. Karty AMD i Intel traktujemy na razie jak brak karty: nie mamy na czym ich sprawdzić.

## Konsekwencje

### Pozytywne

- Tryb lokalny działa bez karty i na karcie 4–6 GB.
- Zajęta karta (np. przez inny program) nie blokuje startu.
- Awaria jednego modelu to kilka sekund przerwy, a nie cisza do końca mszy.

### Negatywne / koszty

- Na procesorze Whisper small gorzej rozpoznaje nazwy własne, a polski głos jest inny.
- Bez karty potrzebny jest mocny procesor. Słabszych nie sprawdziliśmy.
- Po przeniesieniu w trakcie mszy opóźnienie rośnie, a głos może się zmienić.
- Licencja Supertonic (OpenRAIL-M) wymaga informacji, że mowę tworzy komputer. Aplikacja pielgrzyma pokazuje już „Tłumaczenie automatyczne”.
- Nowa bezpośrednia zależność `tract-linalg` (część `tract-onnx`) z włączoną obsługą wielu wątków, a z nią `rayon`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Te same modele w RAM | Ponad 25 s na wypowiedź. |
| Automatyczny podział warstw przez `llama-server` | Dotyczy tylko tłumacza i daje mało: 20 tokenów/s na procesorze, 28 z połową modelu na karcie, 44 z trzema czwartymi, 141 z całym. Zysk to najwyżej pół sekundy na wypowiedź. |
| Supertonic przez Pythona albo ONNX Runtime | Dodatkowy program lub biblioteka do dostarczenia; `tract-onnx` już mamy. |
| Osobny wątek pilnujący procesów | Awarię i tak pierwsza zauważa następna wypowiedź, najwyżej kilka sekund później. |
| Ręczny wybór w ustawieniach | Nadawca nie wie, ile pamięci potrzebują modele. |

## Powiązane

- [ADR-0131](0131-dzwiek-24-khz-do-sluchacza.md), [ADR-0132](0132-nadrabianie-opoznienia-szybszym-mowieniem.md), issues #864, #867
