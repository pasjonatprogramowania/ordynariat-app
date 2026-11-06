# S-04 — Szkice dokumentów widoczne dla pielgrzymów

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** api
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `P1`

## Problem

Reguła odczytu `pilgrimage_documents` dla zalogowanego pielgrzyma nie zawiera
`is_published = true`. UI filtruje szkice po pobraniu, ale API zwraca je w
odpowiedzi, a klient cache'uje wynik w `localStorage`/Cache Storage. Pielgrzym
może odczytać nazwy, opisy i adresy plików nieopublikowanych dokumentów.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/migrations/1751002100_demo_all_pilgrimages.js:52-60` | `USER_OF` bez `is_published`; tylko gałąź DEMO ma warunek |
| `apps/web/src/views/DocumentsView.vue:75` | filtr `is_published` po stronie klienta |
| `packages/api-client/src/repositories.ts:625-631` | cache wyniku |
| `packages/api-client/src/cache.ts` | kolekcja w `CACHEABLE_COLLECTIONS` |

**Pewność:** potwierdzone (reguła + brak filtra serwerowego).

## Zakres

- [ ] Nowa migracja: w gałęzi `USER_OF` dodać `&& is_published = true` (i
      `pilgrimage.status = "published"`).
- [ ] Sprawdzić, czy demo i admin nadal widzą szkice.
- [ ] Dodać test negatywny: pielgrzym nie widzi szkicu, admin widzi.
- [ ] Wyczyścić cache po migracji? Stare wpisy mogą zawierać szkice —
      unieważnić cache dokumentów przy starcie/po deployu.

## Kryteria akceptacji

- [ ] `GET` jako pielgrzym nie zwraca `is_published=false`.
- [ ] Admin pielgrzymki widzi szkice.
- [ ] Test integracyjny w CI.
- [ ] Cache nie serwuje starych szkiców.

## Ryzyka

- Migracja reguły może wymagać restartu PB; zaplanować w oknie wdrożeniowym.
- Nie ukrywać dokumentów, które są celowo „wewnętrzne” dla pielgrzyma.
