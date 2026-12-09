# ADR-0072: Opiekun grupy czyta książkę kontaktów pielgrzymki

- **Status:** Zatwierdzony
- **Data:** 2026-12-09
- **Decydenci:** właściciel produktu (decyzja w przeglądzie PR #444), zespół panelu organizatora
- **Dotyczy:** `people.listRule` i `people.viewRule` (`apps/api/migrations/1751009400_guardian_people.js`), `apps/admin/src/views/ContactsView.vue` (`/kontakt`), `tests/integration/guardian-contacts.test.mjs`; uzupełnia [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md) i [ADR-0042](0042-rola-opiekuna-grupy.md)

## Kontekst

Panel organizatora ma zakładkę „Kontakt" (`/kontakt`), która pokazuje książkę kontaktów pielgrzymki (kolekcja `people`). Rola opiekuna grupy (ADR-0042) jest „read-only jak admin", a `/kontakt` jest dostępny dla całego personelu panelu, czyli dla administracji i opiekunów.

Reguła `people.listRule` z migracji `1751002000` (ADR-0028) daje odczyt tylko administracji pielgrzymki i przypisanemu pielgrzymowi. Opiekun widział więc pustą listę („Brak kontaktów w tej pielgrzymce"), mimo że kontakty istnieją. Błąd wykryto w przeglądzie PR #444 i potwierdzono czytaniem migracji i testem integracyjnym, który przed zmianą kończył się na `kontakt A1 widoczny dla opiekuna A`.

Ograniczenia:
- `people` ma wymagane pole `pilgrimage` i nie ma pola grupy. Zawężenie do grupy wymagałoby zmiany modelu danych.
- Pielgrzymi przypisani do pielgrzymki już czytają tę książkę (ADR-0028), więc jest ona wspólna dla pielgrzymki, nie dla grupy.
- Opiekun nie zapisuje niczego (ADR-0042).

## Decyzja

Przyjmujemy, że opiekun grupy odczytuje rekordy `people` swojej pielgrzymki na tych samych zasadach co pielgrzym przypisany do pielgrzymki:

`(@request.auth.role = "opiekun" && pilgrimage = @request.auth.assigned_pilgrimage)`

Dodajemy tę klauzulę do `listRule` i `viewRule`. Zapis (create, update, delete) zostaje przy administracji właściwej pielgrzymki i superadministratorze. Zmiana jest addytywna: migracja dopisuje klauzulę do istniejących reguł, a `down` ją usuwa. Schemat kolekcji się nie zmienia.

## Konsekwencje

### Pozytywne
- Opiekun widzi kontakty swojej pielgrzymki na `/kontakt` zamiast pustej listy.
- Zakres jest najwęższy, jaki pasuje do modelu danych bez zmiany schematu.

### Negatywne / koszty
- Opiekun czyta całą książkę kontaktów pielgrzymki, także kontakty spoza swojej grupy. To ta sama informacja, którą widzi już pielgrzym tej pielgrzymki (ADR-0028). Nie rozszerza to kategorii danych, ale zwiększa liczbę osób z dostępem do danych kontaktowych wpisanych w książce.
- Zawężenie do grupy wymagałoby pola grupy w `people`, czyli nowego ADR i migracji danych.

### Neutralne
- `apps/api/migrations/expected-schema.json` i wiersz `people` w `docs/architecture/reguly-dostepu.md` są zaktualizowane. Opis kolekcji `people` w `docs/architecture/api.md` wymienia opiekuna.
- `tests/integration/guardian-contacts.test.mjs` sprawdza dostęp pozytywny (opiekun A widzi kontakty A), negatywny (opiekun A nie widzi kontaktów B i nie tworzy, nie zmienia ani nie usuwa żadnego kontaktu) oraz regresję (pielgrzym i anonim).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Ograniczyć `/kontakt` do administracji | Opiekun traci kontakty potrzebne w pracy z grupą. Decyzja właściciela: zmiana reguł serwera. |
| Zakres grupy przez `guardian_group` | `people` nie ma pola grupy. Wymaga zmiany modelu danych i osobnego ADR. |
| Pełny odczyt jak admin, bez ograniczenia do pielgrzymki | Za szeroko. Opiekun ma zakres pielgrzymki jak pielgrzym. |

## Powiązane

- [ADR-0026](0026-przydzial-kont-do-pielgrzymki.md): przypisanie konta do jednej pielgrzymki
- [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md): kontakty i dokumenty per pielgrzymka
- [ADR-0042](0042-rola-opiekuna-grupy.md): rola opiekuna grupy
