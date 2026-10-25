# Przegląd reguł dostępu — checklista przed wydaniem

- **Kiedy:** przy każdej zmianie reguł dostępu **oraz** przed każdym wydaniem produkcyjnym (`R-11` krok 6).
- **Kto:** autor zmiany przygotowuje dowody; przeglądu dokonuje **inna osoba** niż autor (jeśli zespół to jedna osoba — przegląd robi ta sama osoba w odstępie co najmniej jednego dnia, ze świeżym `dump-rules.mjs --check`; odnotować to w rejestrze).
- **Wynik:** każda pozycja `Tak`/`Nie`/`Nie dotyczy`. Jedno `Nie` blokuje merge i wydanie. Wyjątek wymaga issue, terminu i wpisu w rejestrze wyjątków `podatnosci.md` — nie „ustnego” uzgodnienia.
- **Rejestr:** wynik trafia do tabeli „Rejestr przeglądów” w [`reguly-dostepu.md`](reguly-dostepu.md) § 3.

---

## 1. Kompletność nowej kolekcji

- [ ] Migracja zawiera kolekcję i **komplet pięciu reguł** (`list`, `view`, `create`, `update`, `delete`); brak reguły jest świadomą decyzją (`null`), nie przeoczeniem.
- [ ] Kolekcja ma wpis w [`model-danych.md`](model-danych.md) § 3 (pola, relacje, retencja) i w [`reguly-dostepu.md`](reguly-dostepu.md) § 1.
- [ ] Istnieje **test negatywny** „A nie widzi B” dla nowej kolekcji (`tests/integration/access-rules.test.mjs` lub `penetration.spec.mjs`).
- [ ] Test zawiera **wariant pozytywny** — uprawniony widzi to, co powinien.
- [ ] Kolumna „test” w `reguly-dostepu.md` wskazuje konkretny plik, a nie „testy ogólne”.
- [ ] `node scripts/dump-rules.mjs --check` zwraca `0` (dokument zgodny z migracjami).
- [ ] Kolekcja z danymi osobowymi ma wpis w [`rodo.md`](rodo.md) (cel, podstawa, retencja) — `R-01`.

## 2. Bezpieczeństwo reguł

- [ ] **Brak pustych reguł** (`""`) poza świadomie publicznymi: `users.createRule` (rejestracja OTP) — każda inna pusta reguła wymaga uzasadnienia i wpisu w `reguly-dostepu.md` § 4.
- [ ] **Brak reguły `id != ""` / `.id != ""`** na liście lub widoku — to sygnał braku filtrowania (`model-danych.md` § 4 pkt 4).
- [ ] `@request.auth.id != ""` jest używane wyłącznie jako sentinel „zalogowany”, nie jako substytut filtrowania po właścicielu.
- [ ] Każda operacja zapisu ma `@request.auth` **albo** jest jawnie `null` (tylko hook backendowy).
- [ ] Żadna reguła nie ufa frontendowi: reguła działa na danych rekordu i `@request.auth`, nie na polach przysłanych przez klienta jako „zaufane”.
- [ ] `listRule = viewRule` dla kolekcji, w których `expand` może ujawnić dane; rozjazd jest uzasadniony i przetestowany.
- [ ] Publiczny odczyt nie zwraca danych osobowych ani tokenów-capabilities (`ical_token`, `leader_phone`, `contact_*`) — albo decyzja o ich ujawnieniu jest świadoma i opisana.
- [ ] Pola, których nie może zmienić użytkownik (`role`, `user`, `pilgrimage`, `status`, `consent_*`), są pilnowane hookiem **i** testem — sama reguła `update` tego nie gwarantuje.
- [ ] Superuser nie jest używany przez organizatorów; w `users` nie ma nieuzasadnionych kont `role = "admin"` (`ADR-0011` pkt 7).

## 3. Scenariusze wykraczające poza CRUD

- [ ] `expand=user,pilgrimage` respektuje `viewRule` — test PEN-08.
- [ ] `POST /api/batch` miesza operacje dozwolone i niedozwolone; żadna niedozwolona nie przechodzi, dozwolone w tym samym batchu tak — test PEN-09.
- [ ] Subskrypcja realtime (SSE) nie dostarcza zdarzeń z innej pielgrzymki; zdarzenie z własnej dociera w ≤ 3 s — test PEN-10.
- [ ] Zgadywanie identyfikatorów: losowe ID z innej pielgrzymki daje `404`/`403` **i brak danych w ciele** — test PEN-11.
- [ ] Próba eskalacji `role` na `admin` jest odrzucona — test PEN-12.
- [ ] Test batch/realtime/expand nie jest „zielony przez pusto” — asercja sprawdza długość listy lub brak pola, nie tylko status HTTP.

## 4. Dokument i dowody

- [ ] `node scripts/dump-rules.mjs --check` → `0`; wklejony wynik w PR.
- [ ] `node --test tests/integration/access-rules.test.mjs` → wszystkie przechodzą; wklejony wynik.
- [ ] `node --test tests/integration/access-rules/penetration.spec.mjs` → 12 scenariuszy; wklejony wynik z nazwami PEN-01..PEN-12. (Docelowo `npm run test:integration -- penetration`, po rozszerzeniu globu skryptu o `*.spec.mjs`.)
- [ ] `node scripts/dump-rules.mjs` (bez `--check`) nie wypisuje nowych reguł podejrzanych; jeśli wypisuje — każda ma wpis w `reguly-dostepu.md` § 4.
- [ ] Tabela w `reguly-dostepu.md` odpowiada **dosłownie** `expected-schema.json`; brak ręcznych „poprawek” w dokumencie.
- [ ] Wpis w „Rejestrze przeglądów” uzupełniony: data, osoba/rola, commit, wynik, uwagi.

## 5. Bramka

- [ ] Wszystkie pozycje odhaczone (`[x]`) albo `Nie dotyczy` z uzasadnieniem.
- [ ] Znane luki (`admin ↔ pielgrzymka`, publiczny `ical_token`, kontakt lidera grupy) są odnotowane w uwagach rejestru — nie przemilczane.
- [ ] Wydanie może iść dalej tylko wtedy, gdy powyższe jest spełnione. W przeciwnym razie PR wraca do autora; `R-11` nie zamyka zadania.

---

## Dowód do wklejenia w PR (szablon)

```text
node scripts/dump-rules.mjs --check
→ 0 (dokument zgodny z migracjami)

node --test tests/integration/access-rules.test.mjs
→ pass: N, fail: 0

node --test tests/integration/access-rules/penetration.spec.mjs
→ PEN-01..PEN-12: pass: 11, known-gap: 1 (PEN-04), fail: 0

Reguły podejrzane: <lista albo "brak nowych">
Rejestr przeglądów: <data, commit, wynik>
```

Bez tych elementów przegląd uznajemy za niewykonany, nawet jeśli „reguły wyglądają dobrze”.
