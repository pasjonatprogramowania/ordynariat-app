# ADR-0041: Opiekun grupy jako relacja do uczestnika

- **Status:** Zatwierdzony
- **Data:** 2026-11-08
- **Decydenci:** zespół panelu organizatora
- **Dotyczy:** `groups.leader_participant`, `apps/admin/src/components/groups/*`, `packages/shared` (Group, groupFormSchema, mapery)

## Kontekst

Opiekun grupy jest dziś dwoma wolnymi polami tekstowymi (`groups.leader_name`,
`groups.leader_phone`). Tekst nie wskazuje rekordu uczestnika: po zmianie numeru
telefonu uczestnika dane opiekuna są nieaktualne, a organizator wpisuje tę samą
osobę dwa razy (raz jako uczestnika, raz jako tekst). Potrzebny jest link do
uczestnika tej samej pielgrzymki z czytelnym fallbackiem, gdy linku nie ma
(rekordy historyczne, import CSV).

Ograniczenia (AGENTS.md § 13.2): **zakaz kasowania kolumn i danych**. Stare kolumny
`leader_name`/`leader_phone` muszą zostać w bazie; UI ich nie zapisuje, a przy
wyświetlaniu służą jako fallback, gdy brak linku.

## Decyzja

Przyjmujemy opcjonalną relację `groups.leader_participant` (max 1, do
`participants`, bez cascade delete):

- migracja `1751002700_group_leader_participant.js` dodaje pole z guardem
  `fieldNames` (wzór: `1751002600_participants_military.js`), down usuwa pole;
  `groups.leader_name` i `groups.leader_phone` **zostają nietknięte**;
- `packages/shared`: `Group.leaderParticipantId?`, `groupFormSchema.leaderParticipantId`
  (opcjonalny identyfikator), `groupRecordSchema.leader_participant`, mapery
  `toGroup`/`toRawGroup`;
- UI grup: `GroupFormDialog` wybiera opiekuna przez `ParticipantSelect` (lista
  uczestników TEJ pielgrzymki), pokazuje kontakt read-only z wybranego rekordu
  i fallback do starego tekstu, gdy brak linku; kolumna opiekuna w `GroupsView`
  pokazuje linkowanego uczestnika (imię + telefon) albo stary tekst;
- `GroupAddParticipantsDialog` dopisuje/odpina członków grupy przez istniejące
  `adminRepos.groups.assignParticipants` (null = odpięcie).

## Konsekwencje

### Pozytywne

- Jeden opiekun = jeden rekord uczestnika; telefon i e-mail zawsze aktualne.
- Brak migracji danych: stare teksty działają jako fallback bez przepisywania.
- Import/eksport CSV grup bez zmian (kolumny `leaderName`/`leaderPhone`).

### Negatywne / koszty

- Dwa źródła prawdy w okresie przejściowym (tekst + relacja); UI preferuje
  relację, więc rozjazd widać dopiero w bazie.
- Brak walidacji „opiekun z tej samej pielgrzymki" po stronie serwera —
  pilnuje tego UI (lista uczestników jest filtrowana po pielgrzymce);
  hook serwerowy dopiszemy, gdy pojawi się drugi klient zapisujący grupy.

### Neutralne

- Nazwa pola w API: `leader_participant` (snake_case, jak inne relacje).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Usunięcie `leader_name`/`leader_phone` i przepisanie danych na relację | Zakaz kasowania kolumn/danych (§ 13.2); przepisywanie na produkcji ryzykowne bez okna serwisowego |
| Opiekun jako rekord `people` (książka kontaktów) | Opiekun MUSI być uczestnikiem (telefon/e-mail z zapisu); `people` to kontakty zewnętrzne, nie uczestnicy |
| Sam tekst, bez relacji (status quo) | Nie rozwiązuje problemu podwójnych danych i nieaktualnych telefonów |

## Powiązane

- Issues: pakiet B+C+D panelu organizatora (formularze grup)
- Dokumentacja: `docs/architecture/model-danych.md` (kolekcja `groups`)
- ADR-0014 (kontrakt warstwy danych), ADR-0010 § 2 (dane osobowe)
