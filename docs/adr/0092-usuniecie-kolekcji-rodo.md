# ADR-0092: Usunięcie kolekcji RODO bez celu (`data_requests`, `deletion_tokens`, `retention_reports`, `consent_ip_hash`)

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), `apps/api/migrations/`, `apps/api/hooks/participantsValidate.pb.js`, `docs/architecture/model-danych.md`, `docs/architecture/rodo.md`, #508

## Kontekst

[ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md) wprowadził lekką retencję: dane osób znikają `end_date + 14 dni`, bez samoobsługowego eksportu i usuwania konta. Po #501 (usunięcie `gdpr.pb.js`) i #507 (czystka bez raportu) w schemacie zostały zbiory, które nie mają już celu przetwarzania:

- `data_requests` — rejestr wniosków osób z samoobsługi RODO; wnioski obsługuje organizator poza aplikacją;
- `deletion_tokens` — kody potwierdzenia samoobsługowego usunięcia konta;
- `retention_reports` — raporty przed usunięciem z 30-dniową karencją;
- `participants.consent_ip_hash` — skrót adresu IP przy zgodzie; dowodem zgody są `consent_at` i `consent_version`.

Właściciel zdecydował 2026-12-14, że RODO ma być minimalne, i zgodził się na usunięcie tych zbiorów razem z danymi. Przechowywanie danych bez celu przeczy zasadzie minimalizacji (art. 5 ust. 1 lit. c RODO).

## Decyzja

Przyjmujemy usunięcie kolekcji `data_requests`, `deletion_tokens`, `retention_reports` oraz pola `participants.consent_ip_hash` jedną migracją `1751009900_remove_rodo_collections.js`.

- `up` usuwa trzy kolekcje i pole razem z danymi. Zostają `participants.consent_at` i `participants.consent_version`.
- `down` odtwarza schemat (pola, indeksy, reguły dostępu tylko dla superadministratora) **bez danych**.
- Hook `participantsValidate.pb.js` przestaje liczyć skrót IP przy zgodzie. `CONSENT_IP_PEPPER` zostaje, bo jest solą skrótów IP w limitach OTP i opiniach.
- Prawne minimum zostaje bez zmian: wyraźna zgoda na dane o zdrowiu (`consent_health`), klauzula informacyjna, automatyczna czystka z #507.
- `access_logs` zostaje (rotacja 14 dni, #507). Endpoint `GET /api/ordynariat/log-export` zostaje bez zmian: zapisuje wpisy audytu z wielu akcji panelu (eksport, zgody papierowe, przydział grup, publikacja planu), nie tylko eksportu. Uproszczenie (POST, bez `count`/`details` od klienta) należy do #290 pkt 3.

## Konsekwencje

### Pozytywne

- Mniej danych osobowych i mniej kodu: schemat zgodny z realnymi procesami z `rodo.md`.
- Brak zbiorów, które sugerowałyby nieistniejące procesy (wnioski, raporty retencji).

### Negatywne / koszty

- Migracja usuwa dane nieodwracalnie; `down` przywraca tylko schemat. Kopie zapasowe sprzed wdrożenia zawierają te dane do wygaśnięcia (14 dni, #507).
- Brak skrótu IP przy zgodzie: dowód zgody opiera się na `consent_at`, `consent_version` i wpisach `access_logs`.
- `check-migration-compat` zgłasza usunięcie kolekcji i pola jako naruszenie kompatybilności wstecz; to zamierzona zmiana, wymaga świadomej akceptacji w przeglądzie.

### Neutralne

- Wnioski osób (dostęp, sprostowanie, usunięcie) organizator przyjmuje e-mailem i realizuje w panelu (`POST /api/ordynariat/delete-participant`), jak w ADR-0085.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić puste kolekcje | Martwy schemat, reguły i dokumentacja do utrzymania bez celu. |
| Usuwać w trzech wydaniach (README migracji, zasada 2) | Zasada chroni dane w użyciu; te zbiory nie mają czytelników po #501 i #507, a właściciel zgodził się na usunięcie danych. |
| Zostawić `consent_ip_hash` jako dodatkowy dowód zgody | Skrót IP to dana osobowa bez potrzeby przy lekkim modelu ADR-0085. |

## Powiązane

- Issues: #508, #507, #495
- Dokumentacja: `docs/architecture/rodo.md`, `docs/architecture/model-danych.md`
