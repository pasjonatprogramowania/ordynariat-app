# ADR-0086: Spójna bramka proweniencji i pola licencyjne treści (`songs` i `prayers`)

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium, zespół treści/admin
- **Dotyczy:** [ADR-0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md), `packages/shared/src/validation.ts`, `apps/admin/src/components/content/SongFormDialog.vue`, `apps/admin/src/components/content/PrayerFormDialog.vue`, `apps/api/migrations/1751001900_public_songbook.js`

## Kontekst

Zatwierdzony [ADR-0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md) miał dopisaną nieformalną notę „Aktualizacja 2026-11-07” bez nowego ADR-a, a w samej bazie dodano dodatkowo pola licencyjne (`license_status`, `license_code`, `license_url`, `attribution`). Równocześnie w kodzie powstała sprzeczność (#496): `SongFormDialog.vue` blokował publikację bez kompletnej proweniencji, podczas gdy `PrayerFormDialog.vue` pozwalał kliknąć przełącznik `isPublished = true`, ale walidacja `prayerFormSchema` odrzucała zapis błędem `provenance` niewidocznym na ekranie, a reguła PocketBase `PROVENANCE_GATE` i tak ukrywała rekordy bez proweniencji.

## Decyzja

Zastępujemy [ADR-0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md) i przyjmujemy jednolite zasady proweniencji oraz licencji dla `songs` i `prayers`:

1. W schemacie PocketBase (`1751000700_content_provenance.js` i `1751001900_public_songbook.js`) oraz w typach `packages/shared` utrzymujemy komplet 18 pól proweniencji i licencji (w tym `license_status`, `license_code`, `license_url`, `attribution`) oraz bramkę `PROVENANCE_GATE` w publicznym `listRule`/`viewRule`.
2. Oba formularze panelu organizatora — `SongFormDialog.vue` oraz `PrayerFormDialog.vue` — egzekwują dokładnie tę samą regułę co `songFormSchema` i `prayerFormSchema`: przełącznik publikacji `isPublished` jest zablokowany (`!canPublishContent(provenance)`), gdy brak kompletnej proweniencji, z czytelną podpowiedzią w UI.
3. Import masowy i kontrola proweniencji odbywają się przez `catalog.json` / `catalog.generated.json` (`scripts/content-validate.mjs`, `scripts/content-import.mjs`).

## Konsekwencje

### Pozytywne

- Koniec cichych błędów zapisu przy próbie publikacji modlitwy bez proweniencji w `PrayerFormDialog.vue`.
- Pełna zgodność między bazą PocketBase, schematem `zod` (`validation.ts`) i UI admina.

### Negatywne / koszty

- Ręcznie dodana w panelu modlitwa lub pieśń pozostaje szkicem do momentu uzupełnienia proweniencji (np. w imporcie/seedzie).

### Neutralne

- Kolekcje i migracje `1751000700` / `1751001900` nie wymagają zmian w bazie.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zdjęcie `PROVENANCE_GATE` z `prayers` w `validation.ts` i migracji PB | Dopuszczałoby publikację modlitw nieznanego pochodzenia w publicznym API bez ochrony prawnej |
| Pozostawienie nieformalnej aktualizacji w tekście zamrożonego ADR-0018 | Łamało regułę nieedytowania zatwierdzonych ADR-ów oraz ukrywało rozjazd `PrayerFormDialog` vs `SongFormDialog` |

## Powiązane

- Issues: #496, #498, #474
- Dokumentacja: `docs/architecture/adr-current-state.md`
