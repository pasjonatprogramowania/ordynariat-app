# ADR-0161: Testy własności także dla odtwarzacza mszy

- **Status:** Zatwierdzony
- **Data:** 2026-12-30
- **Decydenci:** właściciel produktu (zgoda w rozmowie 2026-12-30), agent implementujący
- **Dotyczy:** `packages/ui/src/composables/useLiveMassPlayer.ts`, [ADR-0126](0126-testy-wlasnosci-fast-check.md)

## Kontekst

Od 23 grudnia odtwarzacz mszy zmieniało kilkanaście commitów, w większości poprawek. Błędy brały się z kolejności
zdarzeń: rozmowa telefoniczna, brak sieci, powrót do karty, „Zatrzymaj”. Zwykłe testy sprawdzają tylko kolejności,
które ktoś przewidział. ADR-0126 dopuszcza `fast-check` tylko w `packages/api-client`.

## Decyzja

1. `fast-check` 5.x jest też zależnością deweloperską `packages/ui`. To ta sama wersja, która już jest w projekcie.
2. Obowiązują zasady z ADR-0126: niezmiennik zamiast konkretnego wyniku, sztuczny zegar, stałe ziarno, osobny zwykły
   test na każdy znaleziony błąd.
3. Test odtwarzacza ma własny model przeglądarki: element audio, sieć, nadajnik, API i pauzę systemu.
4. W Rust i w oknie nadawcy nie dodajemy biblioteki. Tam, gdzie zdarzeń jest mało, zwykła pętla sprawdza wszystkie krótkie ciągi.

## Konsekwencje

### Pozytywne

- Test sprawdza setki kolejności, których nikt nie wypisał ręcznie.
- Przy błędzie biblioteka sama skraca ciąg do najkrótszego.

### Negatywne / koszty

- Model przeglądarki jest uproszczony i trzeba go utrzymywać. Zachowania iPhone'a i Chrome'a dalej sprawdza próba na
  telefonie i E2E.
- Testy `packages/ui` trwają dłużej.

### Neutralne

- Do aplikacji nic nie trafia.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko więcej zwykłych testów | Sprawdzają to, co autor przewidział. |
| Przejście na język Blood, z którego pochodzi pomysł | Wczesna wersja pre-alpha, a potrzebny jest tylko sposób testowania. |
| `loom` albo `miri` w Rust | Nasze błędy to zła kolejność zdarzeń, a nie dostęp do pamięci. |

## Powiązane

- `packages/ui/src/composables/useLiveMassPlayer.properties.test.ts`
- Issue #1006
