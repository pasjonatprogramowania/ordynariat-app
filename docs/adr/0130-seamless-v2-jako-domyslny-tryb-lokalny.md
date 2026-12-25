# ADR-0130: Seamless M4T v2 jako domyślny tryb lokalny mowa na mowę

- **Status:** Proponowany
- **Data:** 2026-12-24
- **Decydenci:** właściciel (model i ustawienie domyślne), agent (sposób uruchamiania, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #859
- **Rozszerza:** [ADR-0128](0128-mowa-na-mowe-przez-openrouter.md) (mowa na mowę jako podstawa także lokalnie)

## Kontekst

Tryb lokalny składa się dziś z trzech modeli: rozpoznawania, tłumaczenia i syntezy. W pomiarze z [ADR-0129](0129-gpt-realtime-mini-przez-openrouter.md)
`facebook/seamless-m4t-v2-large` nie zgubił żadnego z 24 fragmentów kazania. Karta RTX 3070 Ti 8 GB potrzebowała
3,6 GB pamięci. Od końca wypowiedzi do głosu mijało
1,4 i 1,7 s (mediany z dwóch przebiegów). Najgorszy wcześniejszy przebieg dał 2,5 s, najpewniej przez inne obciążenie komputera.

Sprawdziliśmy też, czy da się przyspieszyć model bez utraty jakości. Każdy wariant oceniono na tych samych 24 fragmentach:

| Ustawienie | Od końca wypowiedzi do głosu | Zgubione | Słabsze |
| --- | --- | --- | --- |
| Wypowiedź do 9 s, cisza 300 ms (wybrane) | 1,4–1,7 s | 0 | 3 |
| Wypowiedź do 6 s | 1,3 s | 1 | 4 |
| Cisza 200 ms | 1,3–2,3 s | 1 | 2 |
| Oba skrócenia naraz | 1,2–1,9 s | 2 | 2 |
| Szukanie trzech wersji zdania zamiast jednej | 1,6 s (jeden przebieg) | 3 | 2 |

Rozrzut między powtórkami jest większy niż zysk, a każdy inny wariant coś zgubił. Najwięcej czasu (62%) zajmuje pisanie
tłumaczenia przez model, nie synteza głosu.

## Decyzja

Przyjmujemy Seamless M4T v2 large jako domyślny model trybu lokalnego dla nowych instalacji.

1. Wypowiedź dzielimy po 9 s mowy albo po 300 ms ciszy, tak jak w trybie online.
2. Dotychczasowy zestaw trzech modeli zostaje do wyboru ręcznego. Zapisane ustawienia się nie zmieniają.
3. Model działa w osobnym procesie na `127.0.0.1`, tak jak obecne silniki lokalne, i jest zatrzymywany razem z nadawaniem.
4. Proces to nasz mały serwer w Pythonie z PyTorch, w odizolowanym środowisku z przypiętymi wersjami. Instalator go nie zawiera:
   pobiera się przy pierwszym użyciu, a okno pokazuje wcześniej rozmiar.
5. Wagi mają przypiętą rewizję i sumę SHA-256, a pobieranie działa jak w [ADR-0106](0106-zrodlo-modeli-nadawcy.md).
6. Folder na model i środowisko da się wybrać, także na innym dysku. Przed pobraniem aplikacja sprawdza wolne miejsce i gdy go brakuje,
   nie zaczyna pobierania.
7. Bez karty NVIDIA z co najmniej 6 GB pamięci tryb się nie uruchamia i proponuje tryb online.
8. Okno informuje, że licencja modelu (CC BY-NC 4.0) dopuszcza tylko użytek niekomercyjny.

## Konsekwencje

### Pozytywne

- Bez opłat za usługę i bez internetu do samego tłumaczenia.
- Jeden model zamiast trzech.

### Negatywne / koszty

- Pobranie jest duże: 9,2 GB wag i kilka gigabajtów środowiska PyTorch.
- Python staje się nową zależnością uruchomieniową trybu lokalnego.
- Licencja wyklucza użytek komercyjny.
- Tłumaczenie bywa mniej naturalne niż w modelach online. Nie sprawdzono śpiewu i organów.

### Neutralne

- Tryb online ma osobne ustawienie domyślne z ADR-0129.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Seamless M4T medium | Mniejszy, ale zgubił fragment i dał więcej słabszych tłumaczeń. |
| Fish Realtime-1 mini lokalnie | Sam model językowy waży 72 GB. |
| Obecne trzy modele jako domyślne | Sprzeczne z zasadą z ADR-0128; zostają do wyboru. |

## Powiązane

- Issues: #859, #672
- Dokumentacja: [karta modelu](https://huggingface.co/facebook/seamless-m4t-v2-large)
