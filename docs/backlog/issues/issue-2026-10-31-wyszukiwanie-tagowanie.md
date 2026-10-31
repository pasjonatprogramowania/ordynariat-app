## Cel

Rozbudować wyszukiwanie i tagowanie treści (modlitwy, pieśni, dokumenty, punkty mapy), aby użytkownik mógł szybko znaleźć pozycję po nazwie, indeksie liczbowym lub tagach — również offline.

## Zakres

1. **Wspólny model tagów** w `packages/shared`: `tags: string[]` dla modlitw, pieśni, dokumentów i punktów mapy; normalizacja (trim, lowercase, bez duplikatów).
2. **Wyszukiwanie** po:
   - nazwie/tytule (bez wielkości liter i polskich znaków),
   - indeksie liczbowym (`sort_order`, numer pieśni/modlitwy),
   - tagach (AND/OR do ustalenia; domyślnie AND dla wybranych tagów).
3. **Filtry tagów** w UI jako chipy wielokrotnego wyboru, z licznikiem wyników i czyszczeniem.
4. **Admin**: edycja tagów i `sort_order` dla modlitw, pieśni, dokumentów i punktów mapy; walidacja i podpowiedzi istniejących tagów.
5. **URL**: stan wyszukiwania i filtrów w query params (`?q=&tag=&page=`), aby link był udostępnialny.
6. **Wydajność/offline**: wyszukiwanie lokalne na cache (bez dodatkowych requestów), debounce 250 ms, brak migotania listy.

## Kryteria akceptacji

- [ ] Wyszukanie „różaniec” znajduje modlitwę po tytule i tagu.
- [ ] Wpisanie liczby (np. `12`) znajduje pozycję o `sort_order = 12`.
- [ ] Filtr dwóch tagów zwraca tylko pozycje z oboma tagami.
- [ ] Czyszczenie filtrów przywraca pełną listę.
- [ ] Stan filtrów przetrwa odświeżenie strony (query params).
- [ ] Działa na cache/offline dla wcześniej pobranych treści.
- [ ] Admin pozwala dodać/usunąć tag i zmienić indeks; zmiany widać w aplikacji po odświeżeniu.
- [ ] Testy jednostkowe wyszukiwarki i normalizacji tagów; testy negatywne (brak wyników, złe query).
- [ ] Brak `v-html`, brak nowych zależności bez uzasadnienia.

## Poza zakresem

- Wyszukiwanie pełnotekstowe po treści modlitw/pieśni (do decyzji w osobnym zadaniu).
- Ranking/relewancja wyników.