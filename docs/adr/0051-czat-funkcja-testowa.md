# ADR-0051: Czat pielgrzymki pozostaje funkcją testową (bez statusu legacy)

- **Status:** Zatwierdzony
- **Data:** 2026-11-15
- **Decydenci:** właściciel produktu
- **Dotyczy:** [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md), [ADR-0050](0050-webchat-legacy.md), `apps/web`, `apps/admin`, `apps/api/hooks/chat*`, `packages/ui`, `packages/api-client`, `apps/push-worker`
- **Zastępuje:** [ADR-0050](0050-webchat-legacy.md)

## Kontekst

[ADR-0050](0050-webchat-legacy.md) zamroził czat jako funkcję legacy i zapowiedział
możliwość usunięcia. W praktyce czat jest używany jako **funkcja testowa**
(sprawdzanie przepływu wiadomości, powiadomień, RODO DM i pracy offline) i nie ma
planów jego usunięcia w najbliższym czasie. Zamrożenie blokowało też bieżące
poprawki interfejsu zgłaszane przez właściciela produktu.

## Decyzja

1. Czat pielgrzymki i panel komunikacji organizatora **pozostają funkcją testową**.
2. **Wycofujemy status legacy i zakaz rozwoju** z ADR-0050. ADR-0050 dostaje status
   „Zastąpiony przez ADR-0051”.
3. Komentarze `LEGACY (ADR-0050)` i znaczniki „możliwy do usunięcia” znikają z kodu
   i backlogu.
4. Rozwój czatu jest dozwolony w zakresie potrzeb testowych i zgłoszeń właściciela
   produktu, z zachowaniem zasad RODO ([ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md))
   i reguł dostępu.
5. Usunięcie funkcji wymaga w przyszłości nowej decyzji właściciela produktu i nowego
   ADR; ten dokument nie zobowiązuje do usunięcia.

## Rozważone alternatywy

1. **Pozostawienie ADR-0050 (legacy)** — odrzucone: blokuje poprawki GUI i sugeruje
   plan usunięcia, którego nie ma.
2. **Usunięcie czatu teraz** — odrzucone: funkcja jest potrzebna do testów.
3. **Brak zapisu decyzji** — odrzucone: niejasny status i powrót sporów o zakres prac.

## Konsekwencje

**Pozytywne:** jasny status funkcji testowej, możliwe bieżące poprawki UI,
usunięte mylące znaczniki legacy.

**Negatywne:** czat nadal obciąża utrzymanie (hooki, migracje, testy, tłumaczenia).

**Neutralne:** dane czatu pozostają w bazie; ewentualne usunięcie to osobna decyzja.

## Powiązane

- [ADR-0050](0050-webchat-legacy.md) — zastąpiony
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md)
- [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md)
