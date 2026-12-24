# ADR-0126: Testy własności z fast-check

- **Status:** Zatwierdzony
- **Data:** 2026-12-23
- **Decydenci:** właściciel produktu (zgoda w rozmowie 2026-12-24), agent implementujący
- **Dotyczy:** `packages/api-client/src/queue/`, [ADR-0006](0006-strategia-testow.md), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md)

## Kontekst

Kolejka zapisów offline obiecuje, że nic nie zginie, nic się nie podwoi i wpis jednej osoby nie wyjdzie z konta innej.
Zwykłe testy sprawdzają pojedyncze scenariusze, które ktoś wymyślił. Błędy kolejki powstają jednak z nakładania się
zdarzeń: odrzucenia wpisu w trakcie wysyłki, powrotu sieci, zmiany konta, przeładowania strony. Takich kombinacji jest
za dużo, żeby wypisać je ręcznie.

## Decyzja

Przyjmujemy `fast-check` 5.x jako zależność deweloperską `packages/api-client` do testów własności.

1. Test własności losuje ciąg zdarzeń i sprawdza niezmiennik, a nie konkretny wynik.
2. Zegar jest wirtualny, a magazyn i serwer działają w pamięci. Bez prawdziwych opóźnień i sieci.
3. Ziarno i liczba prób są stałe, więc CI daje zawsze ten sam wynik. Do szerszego szukania służą zmienne `FC_SEED`
   i `FC_RUNS`.
4. Znaleziony błąd dostaje osobny, zwykły test regresji.
5. Test własności powstaje tam, gdzie liczy się kolejność lub nakładanie zdarzeń. Nie zastępuje zwykłych testów.

## Konsekwencje

### Pozytywne

- Pierwsze testy znalazły cztery błędy kolejki, których nie wykryło 25 istniejących testów: trzy przy 300 próbach,
  czwarty przy szerszym szukaniu.
- Przy błędzie biblioteka sama skraca ciąg do najkrótszego, który go wywołuje.

### Negatywne / koszty

- Dwa pakiety więcej w środowisku deweloperskim (`fast-check`, `pure-rand`, oba MIT). Nie trafiają do aplikacji.
- Stałe ziarno sprawdza w CI zawsze te same ciągi. Nowe trzeba uruchomić ręcznie z innym `FC_SEED`.
- Model telefonu i serwera w teście trzeba utrzymywać razem z kolejką.

### Neutralne

- `fast-check` 5 wymaga Node 22.12 lub nowszego.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Własny generator losowych ciągów | Losowanie jest krótkie, ale skracanie ciągu do najmniejszego błędnego to dużo więcej niż 50 linii. |
| Tylko więcej zwykłych testów | Sprawdzają to, co autor przewidział. Znalezionych błędów nikt nie przewidział. |
| Losowe ziarno w każdym przebiegu CI | Czerwony wynik mógłby pojawić się w PR, który nie dotyka kolejki. |

## Powiązane

- `packages/api-client/src/queue/__tests__/writeQueue.properties.test.ts`
- `packages/api-client/src/queue/__tests__/queueWorld.ts`
