# ADR-0023: Jakość treści, kategorie i wyszukiwanie bez diakrytyków

- **Status:** Zatwierdzony
- **Data:** 2026-11-01
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-01), agent implementujący
- **Dotyczy:** [ADR-0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md), [ADR-0022](0022-zbiorczy-import-tresci-paginacja-youtube.md), `apps/api/content/`, `scripts/content-build.mjs`, migracje `1751001300_content_sort.js` i `1751001400_prayer_search_text.js`

## Kontekst

Zrzuty źródeł zawierają artefakty scrapera: adresy URL, opisy bicia i rytmu,
strzałki, puste nawiasy oraz całe artykuły i FAQ, które nie są modlitwami.
Część tytułów powtarza się (np. pięć wersji „Drogi Krzyżowej”), a użytkownik
widzi kilka identycznych pozycji. Lista 2427 modlitw i 882 pieśni wymaga
kategorii i sortowania, bo wyszukiwanie po tytule nie wystarcza.

Wyszukiwanie PocketBase `~` rozróżnia polskie znaki: wpisanie `spiewnik` nie
znajduje `Śpiewnik`, a `droga krzyzowa` nie znajduje `Droga Krzyżowa`.
Użytkownicy w terenie piszą szybko, często bez diakrytyków.

Wymagania:

- każdy rekord jest sprawdzany osobno; raport usunięć jest audytowalny,
- kategorie pochodzą z góry ustalonego, krótkiego zestawu (kilkanaście pozycji),
- wyszukiwanie działa z polskimi znakami i bez nich oraz obejmuje tagi/kategorie,
- sortowanie: domyślne, A–Z, Z–A, najdłuższe, najkrótsze, najnowsze,
- ulubione są zapisywane na koncie i wczytywane po zalogowaniu,
- brak nowych zależności (AGENTS.md § 7).

## Decyzja

Przyjmujemy, że jakość treści jest filtrowana w potoku budowania katalogu,
a wyszukiwanie i kategorie są obsługiwane po stronie API.

1. **Czyszczenie artefaktów.** `scripts/content-build.mjs` usuwa z każdego
   wersu adresy URL, znaczniki bicia/rytmu, strzałki i puste nawiasy; wersy
   będące wyłącznie artefaktem są pomijane. Raport
   `apps/api/content/artifact-report.json` zawiera liczniki per rekord.
2. **Filtr treści.** Modlitwy w innym języku są odrzucane heurystyką gęstości
   polskich diakrytyków i słów funkcyjnych. Artykuły i FAQ (tytuły zaczynające
   się od `Co`, `Czy`, `Jak`, `Dlaczego`, tytuły z `?`, zbiory/spisy, medytacja,
   lectio divina, duchowa adopcja, krótka historia) nie trafiają do katalogu.
3. **Duplikaty.** Rekordy o tym samym tytule (bez wielkości liter i
   diakrytyków) są redukowane do najdłuższej wersji. Raport duplikatów jest
   częścią `artifact-report.json`.
4. **Kategorie.** Stały zestaw: Uwielbienie, Maryjne, Eucharystyczne,
   Wielkopostne, Wielkanocne, Bożonarodzeniowe, Duch Święty, Miłosierdzie,
   Święci, Liturgiczne, Dziękczynne, Błagalne, Inne. Kategoria jest przypisywana
   klasyfikatorem słów kluczowych z tytułu i treści; brak dopasowania daje
   `Inne`. Filtr kategorii działa serwerowo (`category = "..."`).
5. **Wyszukiwanie bez diakrytyków.** `search_text` w `songs` i `prayers` jest
   znormalizowany (NFD bez znaków łączących, `ł` → `l`) i obejmuje tytuł,
   kategorię, tagi (pieśni) oraz treść. Klient normalizuje frazę i pyta
   `title ~ fraza || search_text ~ fraza_znormalizowana`. Dzięki temu
   `spiewnik` i `Śpiewnik` dają ten sam wynik, a tagi/kategorie są wyszukiwalne.
6. **Sortowanie.** `content_length` (długość tekstu pieśni albo treści
   modlitwy) pozwala sortować najdłuższe/najkrótsze serwerowo. Dozwolone
   porządki: `sort_order`, `title`, `-title`, `content_length`,
   `-content_length`, `-created`; klucz cache zawiera sort i kategorię.
7. **Import i czyszczenie bazy.** Importer zapisuje `search_text` i
   `content_length`, a po udanym upsercie usuwa własne rekordy, których nie ma
   już w katalogu (tylko rekordy z notą `Import zbiorczy`). Wersja importera
   jest podbijana, więc istniejące wdrożenia wykonują re-import i prune.
8. **Ulubione.** Ulubione pozostają w kolekcji `favorites` po stronie konta
   (`user = @request.auth.id`); po zalogowaniu i przy zmianie pielgrzymki store
   wczytuje je z API. Nie ma cache lokalnego dla danych osobowych.
9. **UI.** Listy nie pokazują pierwszego wersu jako opisu ani pola autora;
   modlitwy są dzielone na akapity i zawijane do szerokości ekranu; w trybie
   ciemnym diagramy chwytów i akcje mają jasny atrament. Dodano brakujące
   diagramy (`B`, `F#`, `C#`, `G#`, `A#`, `D#`, `Gb`).

## Konsekwencje

### Pozytywne

- Lista nie zawiera artykułów, duplikatów tytułów ani artefaktów scrapera.
- Wyszukiwanie działa niezależnie od polskich znaków i obejmuje tagi/kategorie.
- Użytkownik może sortować i filtrować po kategorii bez pobierania całej listy.
- Ulubione są spójne między urządzeniami po zalogowaniu.
- Każda zmiana treści ma raport usunięć i jest odtwarzalna z buildu.

### Negatywne / koszty

- Klasyfikator i filtr języka są heurystyczne; część rekordów może trafić do
  `Inne` albo zostać odrzucona konserwatywnie. Kategoria nie jest recenzowana
  przez człowieka.
- Deduplikacja po tytule usuwa krótsze warianty tej samej modlitwy; treść
  wariantu przepada (raport pokazuje tytuł i rozmiar).
- `search_text` zwiększa rozmiar rekordów; normalizacja nie obsługuje
  synonimów ani odmiany.
- Prune usuwa wyłącznie rekordy importera; ręczne/redakcyjne rekordy trzeba
  wycofać osobno.

### Neutralne

- `artifact-report.json` jest generowany przy każdym buildzie i wersjonowany.
- Nowe pola (`content_length`, `prayers.search_text`) są opcjonalne; stare
  rekordy dostają wartości przy re-imporcie.
- Kategorie są takie same dla pieśni i modlitw, mimo różnych typów treści.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Klasyfikacja przez LLM/API | Nowa zależność, koszt, brak powtarzalności i kluczy w runtime. |
| Tylko dokładne duplikaty (ten sam hash treści) | Nie usuwa pięciu „Drogi Krzyżowej” o różnych treściach, które widzi użytkownik. |
| Kategorie w kliencie z wczytanych stron | Lista kategorii byłaby niepełna przy paginacji; filtr nie działałby na cały zbiór. |
| Wyszukiwanie tylko `title` | Nie obejmuje treści, tagów ani kategorii; wymaga diakrytyków. |
| Sortowanie w kliencie | Przy 2427 rekordach sortowałoby tylko wczytane strony, nie cały zbiór. |

## Powiązane

- Issues: #156 (proweniencja), ADR-0022 (import i paginacja)
- Dokumentacja: `docs/architecture/model-danych.md`, `apps/api/content/README.md`
