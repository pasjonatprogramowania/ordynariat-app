# ADR-0130: Tryb lokalny z trzech modeli, z filtrem szumu i słowniczkiem

- **Status:** Proponowany
- **Data:** 2026-12-25
- **Decydenci:** właściciel (wybór toru po odsłuchu nagrań), agent (sposób wdrożenia, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issues #672, #859, #860, #861
- **Rozszerza:** [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md)
- **Wyjątek od:** [ADR-0128](0128-mowa-na-mowe-przez-openrouter.md): lokalnie nie używamy jednego modelu mowa na mowę

## Kontekst

Rozważaliśmy zastąpienie trzech modeli lokalnych jednym, `facebook/seamless-m4t-v2-large`. Na krótkich fragmentach kazania wypadał dobrze.
Na 40 minutach mszy (160 zdań mówionych, czytanie, kazanie, łacińskie Credo, organy, modlitwa eucharystyczna) już nie:

| Tor lokalny | Dobre | Słabsze | Brak | Średnie opóźnienie | Podczas organów i łaciny |
| --- | --- | --- | --- | --- | --- |
| Seamless v2 bez filtra | 98 | 23 | 39 | 5,9 s | mówi przypadkowe zdania |
| Seamless v2 z filtrem DPDFNet | 98 | 22 | 40 | 5,0 s | prawie cisza |
| DPDFNet, Whisper turbo, Hy-MT2 1,8B, Chatterbox | 108 | 29 | 23 | 5,4 s | prawie cisza |
| DPDFNet, Whisper turbo, Hy-MT2 7B, Chatterbox | 118 | 20 | 22 | 5,9 s | prawie cisza |

Opóźnienie liczymy od początku francuskiego zdania do początku polskiego. Pomiar robiły skrypty odtwarzające czasy transmisji, nie aplikacja.
Właściciel odsłuchał nagrania: głos Seamless jest nie do przyjęcia, głos Chatterbox jest dobry.

Aplikacja ma dziś ten sam zestaw trzech modeli, ale bez filtra, z małym Whisperem na procesorze (3,1–3,3 s na wypowiedź) i bez słownictwa kościelnego.
„Salle commune” z Ewangelii tłumaczy jako „wspólna sala” zamiast „gospoda”.

## Decyzja

Tryb lokalny to zawsze: filtr DPDFNet, Whisper, Hy-MT2 1,8B i Chatterbox. Seamless nie trafia do aplikacji.

1. **Filtr szumu.** Model `dpdfnet4` (Apache-2.0, 11,6 MB) liczymy w procesie nadawcy biblioteką `tract-onnx`, bez Pythona i bez bibliotek systemowych.
   Dźwięk przechodzi przez filtr przed podziałem na wypowiedzi. Wskaźnik poziomu mikrofonu pokazuje dźwięk sprzed filtra.
2. **Whisper na karcie.** Na Windows używamy wydania `whisper.cpp` dla kart NVIDIA (CUDA 12.4) i modelu `ggml-large-v3-turbo-q5_0`.
   To uchyla punkt 7 z ADR-0116 dla Windows. Na Linuksie zostaje mały model na procesorze, bo wydanie nie ma tam wersji na kartę.
3. **Słowniczek.** Zwroty francusko-polskie leżą w `apps/broadcaster/data/glossary-fr-pl.tsv`. Gdy wypowiedź zawiera zwrot ze słowniczka,
   do modelu idzie tylko on, w układzie polecenia zalecanym przez autorów Hy-MT2. Bez trafienia polecenie się nie zmienia.
   Model nie dostaje poprzednich zdań jako tła (dalszy ciąg przerwanego zdania opisuje [ADR-0133](0133-dopisywanie-dalszego-ciagu-zdania.md)). W próbie 5 minut mszy zamiast bieżącego zdania często tłumaczył poprzednie.
4. **Podział na wypowiedzi.** Po 300 ms ciszy, a gdy mowy było mniej niż 2,5 s, dopiero po 1 s ciszy. Najdłuższa wypowiedź ma 9 s. Próg 2,5 s zamiast 4 s skraca opóźnienie o ok. 1 s ([pomiar](../benchmarks/live-mass-broadcast.md)); jest możliwy dzięki dopisywaniu dalszego ciągu zdania ([ADR-0133](0133-dopisywanie-dalszego-ciagu-zdania.md)).
   Pojedyncze słowo tuż po krótkiej pauzie też trafia do rozpoznania, choć trwa mniej niż 0,5 s.
   Ksiądz robi pauzy w środku zdań. Samo 300 ms dało w 5 minutach mszy 91 strzępów po ok. 2,4 s, które tłumacz musiał zgadywać.
5. Wszystkie pliki mają przypiętą wersję i sumę SHA-256 i pobierają się przy pierwszym użyciu ([ADR-0106](0106-zrodlo-modeli-nadawcy.md)).

## Konsekwencje

### Pozytywne

- Podczas organów i śpiewu po łacinie aplikacja milczy, zamiast mówić przypadkowe zdania.
- Rozpoznanie wypowiedzi trwa ok. 0,24 s zamiast ok. 3 s (RTX 3070 Ti 8 GB).
- W próbie na żywo (5 minut mszy, kod aplikacji) polski głos zaczynał się średnio 1,4 s po rozpoznaniu końca wypowiedzi i ok. 6,3 s od jej początku (jeszcze z progiem 4 s z punktu 4).
  Wszystkie modele naraz zajęły najwyżej 6,4 z 8 GB pamięci karty.
- Bez opłat za usługę, a licencje pozwalają także na użytek komercyjny.

### Negatywne / koszty

- Pobieranie rośnie o ok. 0,8 GB. Rozpakowany silnik Whisper zajmuje ok. 1,3 GB na dysku.
- Whisper na karcie potrzebuje ok. 1 GB jej pamięci.
- Filtr zajmuje ok. jednej czwartej jednego rdzenia procesora i dodaje 20 ms opóźnienia.
- Nowa zależność `tract-onnx` wydłuża kompilację i powiększa program.
- Śpiew po łacinie nie jest tłumaczony.
- Słowniczek działa tylko dla francuskiego i polskiego. Model przepisuje zwrot dosłownie, dlatego wpisujemy go w odmianie pasującej do zdania i bez przyimka.

### Neutralne

- Tryb online ma osobne ustawienia z [ADR-0129](0129-gpt-realtime-mini-przez-openrouter.md).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Seamless M4T v2 | Gubi co czwarte zdanie, bredzi przy muzyce, zły głos, licencja niekomercyjna. |
| Filtr voice-isolator | Obciąża kartę w ok. 40%, a przy organach model nadal bredzi. |
| Hy-MT2 7B | Lepszy, ale z Whisperem i głosem zajmuje prawie całe 8 GB karty. |
| `onnxruntime` do filtra | Wymaga osobnej biblioteki na każdy system. Wynik `tract-onnx` jest taki sam. |
| Własna kompilacja Whispera z Vulkanem | Działałaby na większej liczbie kart, ale musielibyśmy ją sami budować i utrzymywać. |

## Powiązane

- Issues: #672, #859, #860, #861
- Modele: [DPDFNet](https://huggingface.co/Ceva-IP/DPDFNet), [Hy-MT2](https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF)
