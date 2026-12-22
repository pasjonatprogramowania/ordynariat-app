# E8 — Bezpieczeństwo i dane

- **Cel epiku:** domknąć warstwę RODO i bezpieczeństwa systemu: rejestr czynności przetwarzania, zgody z wersją i skrótem IP, retencję z raportem przed usunięciem, prawa osób, maskowanie logów, nagłówki bezpieczeństwa i ochronę przed XSS, limity OTP, brak enumeracji kont, zgodnego z RODO dostawcę poczty, skan podatności, przegląd reguł dostępu, procedurę incydentów i rotację sekretów.
- **Wartość dla użytkownika:** pielgrzym wie, co powierza systemowi i na jak długo, może zobaczyć, poprawić i usunąć swoje dane, a jego kod logowania nigdy nie trafia do logów; organizator nie odpowiada za wyciek listy uczestników, bo reguły dostępu są przetestowane negatywnie i przeglądane przy każdym wydaniu.
- **Zależne epiki:** wymaga E1 (B-02, B-03, B-06, B-07, B-08, B-11, B-14 — model danych, reguły, hooki OTP, log dostępu, eksport), E2 (F-04, F-10, F-11, F-14, F-17 — klient, formularz zapisu, konto, modlitwy, mapa), E3 (E3-13, E3-14 — eksport i obsługa zgód w panelu), E6 (T-06, T-08 — testy reguł dostępu i OTP) oraz E7 (D-04 nagłówki w Caddy, D-17 skan zależności); E5 (C-01, C-03) dodaje nowe kategorie przetwarzania, które R-01 musi wpisać do rejestru jako [PLANOWANE].
- **Definicja ukończenia epiku (DoD):**
  - [ ] `docs/architecture/rodo.md` jest kompletnym rejestrem czynności przetwarzania: każda kategoria danych z `model-danych.md` § 3 ma wiersz z celem, podstawą prawną, odbiorcą i okresem retencji, a każde odwołanie do zadania wskazuje **istniejące** ID (R-01).
  - [ ] Żaden checkbox zgody nie jest zaznaczony domyślnie; zgody zapisują wersję treści, znacznik czasu UTC i **skrót** adresu IP, a dane o zdrowiu (art. 9) mają osobny checkbox (R-02).
  - [ ] Zadanie retencyjne **najpierw raportuje, potem usuwa** i respektuje 30 dni karencji; test dowodzi, że bez raportu nie znika ani jeden rekord (R-03).
  - [ ] Odpowiedź na `request-otp` jest identyczna (status, ciało, rozkład czasu) dla adresu istniejącego i nieistniejącego, a kod OTP nie występuje w żadnym logu (R-05, R-09).
  - [ ] SPF, DKIM i DMARC działają u wybranego dostawcy poczty, umowa powierzenia przetwarzania jest podpisana, a decyzja zapisana w `rodo.md` § 9 — **do tego czasu produkcja nie startuje** (R-10).

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| R-01 | Rejestr czynności przetwarzania: domknięcie `rodo.md` | — | M | `docs/architecture/rodo.md`, `scripts/check-rodo.mjs` |
| R-02 | Zgody: klauzule w UI i zapis zgody z wersją, czasem i skrótem IP | F-10, B-03 | L | `apps/web/src/features/registration/**`, `apps/api/hooks/consent.pb.js` |
| R-03 | Zadanie retencyjne: raport przed usunięciem i 30 dni karencji | B-03, B-11 | L | `apps/api/hooks/retention.pb.js`, `tests/integration/retention/**` |
| R-04 | Prawa osób: dostęp, sprostowanie, eksport JSON, usunięcie konta | F-11, E3-14, B-14, B-11 | L | `packages/api-client/src/repositories/gdprRepo.ts`, `apps/api/hooks/gdpr.pb.js` |
| R-05 | Maskowanie danych osobowych i zakaz kodów OTP w logach | F-04, B-02 | M | `packages/shared/src/logging/maskEmail.ts`, `infra/caddy/Caddyfile` |
| R-06 | Nagłówki bezpieczeństwa: CSP bez `unsafe-inline` dla skryptów, HSTS, Permissions-Policy | D-04 | M | `infra/caddy/Caddyfile`, `tests/e2e/security-headers.spec.ts` |
| R-07 | Ochrona przed XSS: escapowanie popupów mapy, zakaz `v-html`, sanityzacja treści z edytora | F-17, F-14 | L | `packages/ui/src/utils/sanitizeHtml.ts`, `eslint.config.js` |
| R-08 | Ochrona OTP przed nadużyciem: limiter IP i monitoring | B-08, B-07, T-08 | M | `apps/api/migrations/**` (settings), `apps/api/hooks/otp_abuse.pb.js` |
| R-09 | Brak enumeracji kont: identyczna odpowiedź `request-otp` | B-07, T-08 | M | `tests/integration/auth/no-enumeration.spec.ts` |
| R-10 | Dostawca e-mail zgodny z RODO: SPF, DKIM, DMARC, umowa powierzenia | R-01 | L | `docs/architecture/poczta.md`, `docs/architecture/rodo.md` |
| R-11 | Przegląd reguł dostępu i testy penetracyjne wielodostępności | B-06, T-06 | L | `docs/architecture/reguly-dostepu.md`, `scripts/dump-rules.mjs` |
| R-12 | Skanowanie podatności zależności i obrazów | D-17 | M | `.github/workflows/security.yml`, `docs/architecture/podatnosci.md` |
| R-13 | Procedura reagowania na incydenty (art. 33–34) | R-05, R-11 | M | `docs/architecture/incydenty.md`, `docs/architecture/rodo.md` |
| R-14 | Rotacja sekretów: inwentarz, kalendarz, weryfikacja | R-10, R-13 | M | `docs/architecture/sekrety.md`, `scripts/check-secrets.mjs` |

---

## R-01 — Rejestr czynności przetwarzania: domknięcie `rodo.md`

**Cel:** `docs/architecture/rodo.md` jest kompletnym, spójnym i wersjonowanym rejestrem czynności przetwarzania (art. 30 RODO) oraz analizą ryzyka: każde pole z `model-danych.md` ma przypisany cel, podstawę prawną, odbiorcę i okres retencji, a każde odwołanie do zadania wskazuje ID, które faktycznie istnieje w backlogu.

**Kontekst:** dokument istnieje (`docs/architecture/rodo.md`, 11 sekcji) i realizuje ADR-0010 pkt 11, ale zawiera trzy rozjazdy, które trzeba domknąć: (1) § 7 tabeli bezpieczeństwa wiąże maskowanie logów z zadaniem `R-04`, a bezpieczeństwo aplikacji z `R-05` — podczas gdy E2 (F-08, F-14) wiąże CSP z `R-06`, a ochronę przed `v-html` z `R-07`, a E6 wiąże enumerację z `R-09`, limity OTP z `R-08`, a przegląd reguł z `R-11`; (2) `model-danych.md` § 7 poz. 4 kieruje pytanie o zakres `access_logs` (eksport) do `R-09`, a E6 kieruje do `R-09` test enumeracji; (3) `rodo.md` § 9 ma pustą tabelę dostawcy poczty ze wskazaniem zadania `R-10`, co jest **blokadą uruchomienia produkcji**. Dodatkowo E5 (C-01 feed iCal, C-03 powiadomienia push) dodaje kategorie przetwarzania, których w rejestrze nie ma.

**Zależy od:** —

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `docs/architecture/rodo.md` | § 2 (rejestr), § 5 (retencja), § 7 (środki — poprawne ID), § 9 (dostawca), § 10 (incydenty), nowy § 12 „Rejestr zmian i zatwierdzenie" |
| utwórz | `scripts/check-rodo.mjs` | skrypt sprawdzający kompletność i spójność rejestru (uruchamiany w CI) |
| zmień | `docs/architecture/README.md` | link do rejestru z opisem „Dokument obowiązkowy — aktualizowany w tym samym PR-ze co model danych" |
| zmień | `.github/PULL_REQUEST_TEMPLATE.md` | pozycja checklisty: „Zmiana zakresu danych osobowych → aktualizacja `rodo.md`" już istnieje; dopisz wymóg wskazania wiersza rejestru |

**Jak to zrobić (kroki):**
1. Przejdź `model-danych.md` § 3 kolekcja po kolekcji i wypisz **każde** pole zawierające dane osobowe (users: `email`, `name`, `phone`, `active_pilgrimage`, `consent_marketing`, `last_login_at`; participants: dane kontaktowe, `birth_date`, `pesel`, `health_notes`, `emergency_contact`, pola zgód; `access_logs`; `email_messages`; `user_points`). Dla każdego ustal, do którego z siedmiu celów w § 2 należy.
2. Uzupełnij § 2 o brakujące cele: **eksport iCal** (C-01) i **powiadomienia push** (C-03) oznacz jako `[PLANOWANE]` z adnotacją „wymaga ADR-0012 i decyzji człowieka przed uruchomieniem" — nie wpisuj podstawy prawnej, której nie ma.
3. Popraw w § 7 odwołania do zadań tak, aby wskazywały istniejące ID: maskowanie logów → `R-05`, bezpieczeństwo aplikacji (CSP) → `R-06`, XSS i `v-html` → `R-07`, limity i nadużycia OTP → `R-08`, enumeracja → `R-09`, przegląd reguł i testy wielodostępne → `R-11`, retencja → `R-03`, prawa osób → `R-04`, podatności → `R-12`, incydenty → `R-13`, rotacja sekretów → `R-14`, backupy → `D-11`–`D-13`, reguły dostępu → `B-06`, test negatywny → `T-06`, rejestr dostępu → `B-11`.
4. Dopisz do § 5 wiersz „Raporty retencyjne" (retencja 24 miesiące, bo sam raport jest dokumentem procesu) i wiersz „Wnioski osób (rejestr)" (24 miesiące) — dziś brak, a § 6 obiecuje termin 30 dni bez miejsca na dowód.
5. W § 9 wpisz znacznik `BLOKADA PRODUKCJI` przy tabeli dostawcy i link do `R-10` — uruchomienie produkcji bez podpisanej umowy powierzenia jest niedozwolone.
6. Popraw szósty punkt § 4 tak, aby nie sugerował istnienia osobnej kolekcji zgód: zgodnie z `model-danych.md` § 3.4 i `rodo.md` § 4 zgody są **polami rekordu `participants`** (`consent_processing`, `consent_health`, `consent_image` + `consent_version`, `consent_at`, `consent_ip_hash`), a nie kolekcją `consents`. Jeśli E2 (F-10) mówi o kolekcji `consents`, to nazwa opisowa — jedno źródło prawdy to `model-danych.md`. Zapisz to zdanie w § 4, żeby nikt nie tworzył drugiej kolekcji.
7. Dodaj § 12 „Rejestr zmian": tabela (wersja, data, autor, zakres zmiany, zatwierdził). Bez tego nie da się wykazać, która wersja klauzul obowiązywała w danej pielgrzymce.
8. `scripts/check-rodo.mjs`: skrypt czyta `rodo.md` i `model-danych.md` oraz pliki epików i sprawdza: (a) każda sekcja wymagana przez szablon (1–12) istnieje; (b) każdy wiersz § 2 ma wypełnione wszystkie kolumny (brak `—` w kolumnach „Podstawa prawna" i „Retencja"); (c) każde ID zadania wspomniane w dokumencie istnieje w `docs/backlog/epiki/*.md`; (d) każda kolekcja z `model-danych.md` § 3 występuje w co najmniej jednym wierszu § 2. Kod wyjścia 1 przy naruszeniu — uruchamiany w CI (D-05).

**Kontrakt / interfejsy:**
- `node scripts/check-rodo.mjs` → kod 0/1 + wypis naruszeń w formacie `<plik>:<linia>: <opis>`.
- Konwencja odwołań w dokumencie: wyłącznie `R-04` (ID) zamiast opisów słownych („zadanie retencyjne") — dzięki temu skrypt może je weryfikować.
- Znacznik `BLOKADA PRODUKCJI` jest jedynym dopuszczalnym sposobem oznaczenia pozycji wstrzymującej start — używany też w `operacje.md` (N-06).

**Testy (obowiązkowe):**
- `tests/unit/docs/check-rodo.spec.ts` (skrypt jako funkcja, fixture'y w `tests/unit/docs/__fixtures__/`): (a) rejestr z pustą kolumną „Podstawa prawna" → kod 1; (b) odwołanie do nieistniejącego zadania `X-99` → kod 1; (c) kolekcja z `model-danych.md` nieobecna w rejestrze → kod 1; (d) poprawny dokument → kod 0.
- Test negatywny: skrypt nie przechodzi, gdy § 9 nie zawiera znacznika `BLOKADA PRODUKCJI`.
- Komenda: `npm run test:unit -- check-rodo`, `node scripts/check-rodo.mjs`.

**Kryteria akceptacji:**
- [ ] Każde pole z danymi osobowymi z `model-danych.md` § 3 ma wiersz w rejestrze (dowód: tabela mapowania wklejona w PR).
- [ ] W dokumencie nie ma ani jednego odwołania do nieistniejącego ID (dowód: wynik `node scripts/check-rodo.mjs`).
- [ ] § 9 zawiera znacznik `BLOKADA PRODUKCJI` i link do R-10.
- [ ] Dokument ma sekcję „Rejestr zmian" z wersją i datą.
- [ ] Zgody są opisane jako pola `participants`, nie jako osobna kolekcja.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-rodo.mjs` → wklejony wynik `OK: 12 sekcji, 9 celów, 0 nieznanych ID`.
- Wklejona tabela mapowania „pole z model-danych.md → cel w rejestrze" (co najmniej 20 wierszy).
- Wklejony `git diff --stat docs/architecture/rodo.md`.

**ADR:** ADR-0010 pkt 11 (rejestr prowadzony w `rodo.md`, aktualizowany w tym samym PR-ze), ADR-0010 pkt 4 (retencja), AGENTS.md § 10.1 (ADR-ów zatwierdzonych nie edytujemy — dlatego rozjazdy numeracji opisujemy w indeksie ADR, zadanie N-08).
**Ryzyka / uwagi:** Nie zmieniaj treści istniejących ADR-ów, nawet gdy ich odwołania do zadań są nieaktualne — errata należy do `docs/adr/README.md` (N-08). Zapis w rejestrze to nie opinia prawna (zastrzeżenie jest już w nagłówku dokumentu) — nie usuwaj go. Jeśli okaże się, że któraś kategoria danych nie ma podstawy prawnej (np. wizerunek bez zgody), to nie „dopisz podstawę", tylko zgłoś to człowiekowi jako blokadę.

---

## R-02 — Zgody: klauzule w UI i zapis zgody z wersją, czasem i skrótem IP

**Cel:** zgody są zbierane w formularzu zapisu jako osobne, **domyślnie niezaznaczone** checkboxy, a każda zgoda trafia do bazy z wersją treści, znacznikiem czasu UTC i skrótem adresu IP — tak, żeby dało się wykazać, na co i kiedy użytkownik się zgodził.

**Kontekst:** ADR-0010 pkt 3 wymaga trzech rzeczy: klauzuli informacyjnej w formularzu, osobnego checkboxa na dane o zdrowiu (art. 9) i rejestrowania zgód z datą, wersją i adresem IP; `rodo.md` § 4 doprecyzowuje, że zapisujemy **skrót** IP (`consent_ip_hash`), a nie pełny adres. E2 (F-10) buduje formularz i wprost odkłada część serwerową do tego zadania (`E2-frontend-pielgrzym.md`, F-10 „Ryzyka / uwagi": „Zapis zgód po stronie serwera … należy do R-02"). Dziś nie ma ani pól w bazie, ani komponentu checkboxa.

**Zależy od:** F-10, B-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `apps/api/migrations/**` (migracja na `participants`) | pola `consent_processing`, `consent_health`, `consent_image`, `consent_version`, `consent_at`, `consent_ip_hash` |
| utwórz | `apps/api/hooks/consent.pb.js` | walidacja po stronie serwera: brak wymaganej zgody = odrzucenie zapisu; wyliczenie skrótu IP |
| utwórz | `packages/shared/src/consent/consentTexts.ts` | treści klauzul + `CONSENT_VERSION` (jedno źródło wersji) |
| utwórz | `packages/shared/src/consent/consentSchema.ts` | schemat zod zgód z `superRefine` zależnym od konfiguracji pielgrzymki |
| zmień | `apps/web/src/features/registration/components/ConsentCheckbox.vue` | komponent checkboxa z linkiem do klauzuli i komunikatem błędu |
| zmień | `apps/web/src/features/registration/views/RegistrationView.vue` | trzy checkboxy (przetwarzanie, zdrowie, wizerunek) — wszystkie domyślnie niezaznaczone |
| utwórz | `apps/web/src/features/account/composables/useConsentWithdrawal.ts` | wycofanie zgody z poziomu konta bez kontaktu z organizatorem |

**Jak to zrobić (kroki):**
1. Migracja: dodaj do `participants` pola `consent_processing` (bool, wymagane), `consent_health` (bool), `consent_image` (bool), `consent_version` (text, wymagane), `consent_at` (date, wymagane), `consent_ip_hash` (text, opcjonalne — brak, gdy zapis prowadzi organizator z papieru). **Nie twórz kolekcji `consents`** — `model-danych.md` § 3.4 i `rodo.md` § 4 są źródłem prawdy.
2. `consentTexts.ts`: obiekt z treścią klauzul i stałą `CONSENT_VERSION = '2026-10-11-v1'`; zmiana treści **musi** podnieść wersję (test to sprawdza). Treść klauzuli jest konfigurowalna per pielgrzymka przez `pilgrimages.privacy_policy_url` (`rodo.md` § 4 pkt 6) — system nie wymyśla treści prawnych.
3. `ConsentCheckbox.vue`: `v-checkbox` z `:model-value` i `@update:model-value`, etykietą z klauzulą, linkiem `target="_blank" rel="noopener"`, atrybutem `data-testid` i komunikatem błędu z `pl.json`. Checkbox jest **niezaznaczony przy pierwszym renderze** — nie czytaj wartości z localStorage ani z profilu (`rodo.md` § 4 pkt 1).
4. Widok rejestracji: checkbox zdrowia pojawia się i jest wymagany **tylko** gdy pielgrzymka zbiera dane o zdrowiu (`pilgrimages` — flaga konfiguracyjna z E3-06); checkbox wizerunku jest opcjonalny i niezależny. Kolejność: przetwarzanie → zdrowie → wizerunek → komunikacja (`users.consent_marketing`, zbierana na koncie).
5. `consent.pb.js`: hook `onRecordCreateRequest` dla `participants` — gdy brakuje `consent_processing = true`, zwróć `400` z kodem `consent_required`; gdy wypełniono `health_notes`, a brak `consent_health = true`, zwróć `400` z kodem `health_consent_required`. Serwer nie ufa klientowi (E8 nie może zależeć od walidacji w Vue).
6. Skrót IP: `consent_ip_hash = sha256(ip + PEPPER)`, gdzie `PEPPER` to sekret środowiskowy (`CONSENT_IP_PEPPER` w `.env.example`, opisany w R-14 jako sekret do rotacji). Nigdy nie zapisuj pełnego IP w `participants`. Skrót nie jest danym odwracalnym, ale jest danym osobową — traktuj go jak dane osobowe w eksporcie (R-04) i w rejestrze (R-01).
7. Wycofanie zgody: `useConsentWithdrawal()` ustawia odpowiednie pole na `false`, zapisuje `consent_at` wycofania i — jeśli wycofano zgodę na przetwarzanie — proponuje usunięcie konta (R-04). Wycofanie nie wymaga kontaktu z organizatorem (`rodo.md` § 4 pkt 5).
8. Zapis wersji: `consent_at` i `consent_version` ustawiane **na serwerze** w hooku (nie z formularza) — data z przeglądarki jest niezaufana, a ADR-0003 pkt 2 wymaga UTC.

**Kontrakt / interfejsy:**
- `interface Consents { processing: boolean; health: boolean; image: boolean; version: string; acceptedAt: string; ipHash: string | null }`
- `CONSENT_VERSION: string` — eksport z `packages/shared`; hook waliduje, że przesłana wersja jest równa aktualnej (rozjazd = `400` `consent_version_mismatch`).
- Kody błędów: `consent_required`, `health_consent_required`, `consent_version_mismatch` (mapowane w UI na komunikaty z `pl.json`).
- `data-testid`: `consent-processing`, `consent-health`, `consent-image`, `consent-withdraw`.
- Zasada wiążąca: żadne pole zgody nie ma wartości domyślnej `true` ani w migracji, ani w schemacie, ani w formularzu.

**Testy (obowiązkowe):**
- `tests/integration/consent/consent.spec.ts` (harness T-02): (a) zapis bez `consent_processing` → `400` i brak rekordu; (b) `health_notes` wypełnione bez `consent_health` → `400` i brak rekordu; (c) poprawny zapis → rekord ma `consent_version` równy `CONSENT_VERSION`, `consent_at` w UTC (asercja na format `Z`) i `consent_ip_hash` różny od przesłanego IP; (d) ponowny zapis z nieaktualną wersją → `400`.
- `apps/web/src/features/registration/__tests__/consentCheckbox.spec.ts`: checkbox renderuje się niezaznaczony; kliknięcie w etykietę zaznacza; brak zaznaczenia przy wysyłce blokuje żądanie (0 wywołań sieciowych).
- Test negatywny (RODO): pełny adres IP nie występuje w żadnym polu rekordu ani w odpowiedzi API — asercja na cały JSON odpowiedzi.
- Komenda: `npm run test:integration -- consent`, `npm run test -w @ordynariat/web -- consent`.

**Kryteria akceptacji:**
- [ ] Wszystkie checkboxy zgód są domyślnie niezaznaczone (dowód: zrzut ekranu formularza przed interakcją).
- [ ] Zapis zgody zawiera wersję, znacznik czasu UTC i skrót IP; pełny IP nie występuje w bazie (dowód: zrzut rekordu).
- [ ] Dane o zdrowiu bez osobnej zgody nie przechodzą — po stronie serwera, nie tylko w UI (dowód: wynik testu integracyjnego).
- [ ] Wycofanie zgody działa z poziomu konta bez udziału organizatora.
- [ ] Treść klauzul ma jedno źródło (`consentTexts.ts`) i wersję podnoszoną razem z treścią.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- consent` → wklejony wynik.
- Zrzut ekranu formularza (360 px) z widocznymi, niezaznaczonymi checkboxami i linkiem do klauzuli.
- Wklejony fragment rekordu `participants` z polami zgód (`consent_at`, `consent_version`, `consent_ip_hash`) — z zamaskowanymi danymi.

**ADR:** ADR-0010 pkt 2 (minimalizacja), pkt 3 (klauzule, osobny checkbox art. 9, rejestrowanie zgód z wersją i IP), pkt 11 (aktualizacja rejestru w tym samym PR-ze), `rodo.md` § 4 (wymagania techniczne zgód).
**Ryzyka / uwagi:** Skrót IP z solą to nadal dana osobowa — nie loguj go i uwzględnij w eksporcie oraz w retencji (`participants` jest usuwany po 12 miesiącach razem ze skrótem). Zmiana treści klauzuli bez podniesienia `CONSENT_VERSION` unieważnia dowód zgody — dlatego wersja jest w jednym pliku i pilnowana testem. Nie tłumacz zgody na język prawniczy w UI: użytkownik ma 30–70 lat i musi zrozumieć, na co się zgadza (N-07 opisuje to samo z perspektywy organizatora).

---

## R-03 — Zadanie retencyjne: raport przed usunięciem i 30 dni karencji

**Cel:** zadanie cykliczne raz na dobę wylicza rekordy, którym minął okres retencji, **najpierw wysyła raport** z liczbą i zakresem planowanego usunięcia, a usuwa (lub anonimizuje) dopiero po 30 dniach karencji — chyba że administrator potwierdzi wcześniej.

**Kontekst:** ADR-0010 pkt 4 wymaga usuwania danych uczestnika 12 miesięcy po zakończeniu pielgrzymki, automatycznie, z raportem **przed** usunięciem „na wypadek pomyłki w konfiguracji", oraz okresu karencji 30 dni. `rodo.md` § 5 doprecyzowuje okresy: uczestnicy 12 miesięcy (konfigurowalne w dół, nigdy w górę), logi dostępu 12 miesięcy, logi uwierzytelniania 12 miesięcy, kolejka e-maili 90 dni, kody OTP — cron PocketBase. Panel (E3-12, E3-14) pokazuje informację o terminie, ale **nie** usuwa danych ręcznie.

**Zależy od:** B-03, B-11

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/hooks/retention.pb.js` | cron dzienny: wyliczenie, raport, karencja, usunięcie, log |
| zmień | `apps/api/migrations/**` | kolekcja `retention_reports` (id, planned_for, record_count, scope_json, status, executed_at, executed_by) |
| utwórz | `apps/api/seed/retention-recipient.mjs` | ustawienie odbiorcy raportu (adres z sekretu, nie z kodu) |
| utwórz | `tests/integration/retention/retention.spec.ts` | testy pełnego cyklu z fałszywym zegarem |
| zmień | `docs/architecture/rodo.md` | § 5: potwierdzenie mechanizmu i okres retencji raportów |
| zmień | `apps/admin/src/features/status/views/SystemStatusView.vue` | kafelek „najbliższe usunięcie: N rekordów za M dni" (dane z `retention_reports`) |

**Jak to zrobić (kroki):**
1. Wyliczenie zakresu: dla każdej pielgrzymki policz `end_date + retention_months (domyślnie 12)`; jeśli dziś > ta data, rekordy `participants` tej pielgrzymki są „wymagalne". Użyj `pilgrimages.retention_months`, ale **odrzuć** wartość > 12 (ADR-0010 pkt 4: organizator może skrócić, nie wydłużyć) i zapisz ostrzeżenie w raporcie.
2. Zakres obowiązkowy raportu: liczba rekordów `participants`, liczba plików w `storage/` powiązanych z tymi rekordami, liczba wpisów `access_logs` starszych niż 12 miesięcy, liczba wpisów `email_messages` starszych niż 90 dni, identyfikatory pielgrzymek, data najstarszego i najnowszego rekordu. Raport jest **nieodwracalnym dowodem procesu** — zapis w `retention_reports` (`scope_json`) i wysyłka e-maila przez interfejs `Mailer` (w testach atrapa).
3. Karencja: po zapisaniu raportu ustaw `planned_for = now + 30 dni`. Wykonanie usuwa wyłącznie rekordy objęte raportem, którego `planned_for` minęło i który ma status `approved` lub `auto`. Domyślnie `auto` po 30 dniach (ADR-0010 pkt 4), z możliwością `approved` wcześniej przez administratora.
4. Anonimizacja zamiast usunięcia tam, gdzie potrzebna jest statystyka: pola identyfikujące (`first_name`, `last_name`, `email`, `phone`, `birth_date`, `pesel`, `health_notes`, `emergency_contact`) są czyszczone, a rekord zachowuje `pilgrimage` i `status`. Zapis w raporcie: ile usunięto, ile zanonimizowano.
5. Log dostępu: każde wykonanie dopisuje wpis do `access_logs` z akcją `delete_data` i liczbą rekordów (ADR-0010 pkt 6, `model-danych.md` § 3.12). Bez tego nie da się wykazać, kto i kiedy usunął dane.
6. Idempotencja: ponowne uruchomienie tego samego dnia nie tworzy drugiego raportu dla tego samego zakresu (`upsert` po `planned_for` + `scope_hash`) i nie usuwa dwa razy. Zadanie musi być bezpieczne przy równoległym starcie dwóch kontenerów (blokada w bazie, nie w pamięci).
7. Tryb `--dry-run`: zadanie domyślnie **nie usuwa** niczego, dopóki nie zostanie jawnie włączone zmienną środowiskową `RETENTION_EXECUTE=true`. Pierwsze uruchomienie na produkcji musi być raportem (dowód: wpis w `retention_reports` ze statusem `planned`).
8. Cron: użyj wbudowanego crona PocketBase (`0 3 * * *` UTC — poza godzinami szczytu, ADR-0002 „SQLite = jeden zapisujący"). Nie uruchamiaj ciężkiego usuwania w trakcie wydarzeń pielgrzymki: jeśli jakakolwiek pielgrzymka ma `end_date` w przyszłości, usuń z zakresu wyłącznie rekordy pielgrzymek zakończonych.
9. Powiadomienie o wyniku: e-mail do odbiorcy z R-15? — nie: do odbiorcy wskazanego w sekrecie (`RETENTION_REPORT_TO`), z liczbą usuniętych rekordów i linkiem do rejestru. Brak odbiorcy = zadanie nie startuje (fail fast), bo raport bez odbiorcy jest bezużyteczny (analogicznie do alertów w D-15).

**Kontrakt / interfejsy:**
- `interface RetentionReport { id: string; plannedFor: string; scopeHash: string; recordCount: number; anonymizedCount: number; scopes: RetentionScope[]; status: 'planned' | 'approved' | 'executed' | 'cancelled'; executedAt: string | null }`
- `computeDueRecords(now: Date): RetentionScope[]` — czysta funkcja, testowana bez bazy (TDD, ADR-0006 pkt 1).
- `executeRetention(reportId: string): Promise<{ deleted: number; anonymized: number }>`
- Zmienne środowiskowe: `RETENTION_EXECUTE` (domyślnie `false`), `RETENTION_REPORT_TO` (wymagane przy `true`), `RETENTION_GRACE_DAYS=30`.
- Zasada wiążąca: żadna ścieżka kodu nie usuwa danych osobowych bez istniejącego raportu z minionym `planned_for`.

**Testy (obowiązkowe):**
- `tests/integration/retention/retention.spec.ts` (fałszywy zegar): (a) pielgrzymka zakończona 13 miesięcy temu → raport zawiera jej uczestników; (b) wykonanie przed upływem 30 dni karencji → **0 usunięć** i status `planned`; (c) po 30 dniach z `RETENTION_EXECUTE=true` → liczba usuniętych rekordów równa liczbie z raportu; (d) ponowne uruchomienie tego samego dnia nie tworzy drugiego raportu; (e) `retention_months = 24` jest odrzucone i zgłoszone w raporcie; (f) po usunięciu w `access_logs` jest dokładnie jeden wpis `delete_data` z właściwą liczbą rekordów.
- Test jednostkowy `computeDueRecords` na danych brzegowych: pielgrzymka kończąca się dziś, data 29.02, strefa UTC vs lokalna.
- Test negatywny (najważniejszy): brak raportu → próba usunięcia kończy się błędem, a rekordy pozostają w bazie (asercja na liczbę rekordów przed i po).
- Komenda: `npm run test:integration -- retention`.

**Kryteria akceptacji:**
- [ ] Zadanie nigdy nie usuwa danych bez wcześniejszego raportu — test negatywny to potwierdza.
- [ ] Karencja 30 dni jest respektowana; administrator może przyspieszyć, ale nie skrócić poniżej zera.
- [ ] Każde usunięcie ma wpis w `access_logs` z liczbą rekordów.
- [ ] Retencja nigdy nie wydłuża okresu powyżej 12 miesięcy.
- [ ] Panel pokazuje liczbę rekordów oczekujących na usunięcie i datę wykonania.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- retention` → wklejony wynik z liczbą scenariuszy.
- Zrzut treści `retention_reports` przed i po wykonaniu (dwa wpisy: `planned` → `executed`).
- Wklejony fragment logu crona z godziną uruchomienia w UTC.

**ADR:** ADR-0010 pkt 4 (retencja 12 miesięcy, raport przed usunięciem, karencja), pkt 6 (log dostępu), `rodo.md` § 5 (okresy dla poszczególnych kategorii), ADR-0002 (cron i jeden zapisujący w SQLite).
**Ryzyka / uwagi:** Usuwanie danych jest nieodwracalne — każde rozszerzenie zakresu (nowa kolekcja) wymaga nowego testu i wpisu w `rodo.md` § 5. Nie usuwaj rekordów pielgrzymek, które się jeszcze nie zakończyły, nawet jeśli dane wyglądają na porzucone. Backup (D-11) jest jedyną drogą odwrotu: raport musi zawierać identyfikatory, żeby dało się odtworzyć pojedynczy rekord z kopii w okresie karencji.

---

## R-04 — Prawa osób: dostęp, sprostowanie, eksport JSON, usunięcie konta

**Cel:** każdy użytkownik może zobaczyć wszystkie swoje dane, poprawić je, wyeksportować do pliku JSON i trwale usunąć konto (potwierdzenie dwuetapowe), a każde takie zdarzenie trafia do rejestru dostępu i do rejestru wniosków z terminem 30 dni.

**Kontekst:** ADR-0010 pkt 5 wymaga realizacji praw w UI (podgląd, edycja, eksport, usunięcie konta z zachowaniem anonimowych statystyk); `rodo.md` § 6 dopisuje prawo do ograniczenia (status `cancelled`) i sprzeciwu (wycofanie zgody) oraz termin 30 dni z obowiązkiem eskalacji. E2 (F-11) buduje ekran „Moje konto", E3-14 obsługuje zgody i wnioski z panelu, B-14 (E1) dostarcza eksport danych, B-11 — rejestr dostępu. `model-danych.md` § 7 poz. 4 zostawia otwarte pytanie, czy `access_logs` obejmuje eksport — to zadanie je rozstrzyga (tak, akcja `export_participants`).

**Zależy od:** F-11, E3-14, B-14, B-11

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/api-client/src/repositories/gdprRepo.ts` | `exportMyData()`, `requestDeletion()`, `confirmDeletion(token)`, `rectify(fields)` |
| utwórz | `apps/api/hooks/gdpr.pb.js` | twarde usunięcie rekordu i danych powiązanych, anonimizacja statystyk, log |
| zmień | `apps/web/src/features/account/views/AccountView.vue` | sekcje: moje dane, eksport, usunięcie konta |
| utwórz | `apps/web/src/features/account/components/DeleteAccountDialog.vue` | potwierdzenie dwuetapowe (przepisanie adresu e-mail + ponowne OTP) |
| utwórz | `apps/web/src/features/account/composables/useDataExport.ts` | pobranie pliku JSON z nazwą zawierającą datę |
| zmień | `apps/admin/src/features/gdpr/**` | rejestr wniosków: data wpływu, termin 30 dni, status, dowód odpowiedzi |
| zmień | `docs/architecture/rodo.md` | § 6: potwierdzenie realizacji i miejsce rejestru wniosków |

**Jak to zrobić (kroki):**
1. Eksport: `exportMyData()` pobiera wyłącznie dane zalogowanego użytkownika — rekord `users`, jego rekordy `participants` (wraz z polami zgód), `favorites`, `user_points`, wpisy `access_logs`, w których **on jest podmiotem** (nie aktorem). Zakaz dołączania danych innych osób (`emergency_contact` jest danymi osoby trzeciej wskazanej przez samego uczestnika — dołącz go, bo użytkownik go podał, ale oznacz w pliku jako „dane osoby trzeciej").
2. Format: jeden plik JSON z sekcjami i nagłówkiem `{ exportedAt, formatVersion: 1, subject: 'user' }`; nazwa pliku `ordynariat-moje-dane-YYYY-MM-DD.json`. Plik nie zawiera tokenów, hashy IP innych osób ani identyfikatorów technicznych, których użytkownik nie potrzebuje.
3. Usunięcie konta — dwuetapowe: krok 1 to dialog z informacją, co zostanie usunięte (i czego nie da się cofnąć), plus przepisanie adresu e-mail; krok 2 to ponowne uwierzytelnienie kodem OTP wysłanym na ten adres. Bez obu kroków żądanie nie powstaje (test negatywny).
4. Wykonanie usunięcia (`gdpr.pb.js`): twarde usunięcie rekordu `users` oraz rekordów `participants`, `favorites`, `user_points`; rekordy `participants` prowadzone „papierowo" przez organizatora (bez konta) **nie** są usuwane tym mechanizmem — to wniosek do organizatora (E3-14). Statystyki: zachowaj wyłącznie zagregowane liczby (liczba uczestników pielgrzymki) — anonimizacja, nie kopia rekordu.
5. Rejestr wniosków: każdy wniosek (eksport, sprostowanie, usunięcie, ograniczenie, sprzeciw) dostaje wpis z datą wpływu i terminem `+30 dni`; po 25 dniach bez realizacji system wysyła przypomnienie do administratora, a po 30 dniach oznacza przekroczenie i eskaluje (`rodo.md` § 6: „brak odpowiedzi w tym terminie jest błędem procesu").
6. Sprostowanie: użytkownik edytuje własne dane kontaktowe tylko gdy `status != 'cancelled'` (`model-danych.md` § 4, reguła aktualizacji `participants`); pola, których nie może zmienić (`pesel`, `health_notes`), są oznaczone „wymaga kontaktu z organizatorem" i generują wniosek do panelu.
7. Log dostępu: eksport dopisuje do `access_logs` akcję `export_participants` (dla panelu) lub `export_own_data` (dla użytkownika) z liczbą rekordów — to rozstrzygnięcie `model-danych.md` § 7 poz. 4 i jednocześnie domknięcie zakresu z R-11.
8. Współpraca z panelem: E3-14 obsługuje wnioski organizatora (uczestnik bez konta), R-04 dostarcza API i rejestr; oba widoki czytają ten sam rejestr — nie twórz drugiego.

**Kontrakt / interfejsy:**
- `exportMyData(): Promise<{ blob: Blob; filename: string; recordCount: number }>`
- `requestDeletion(input: { email: string; confirmText: string }): Promise<Result<{ token: string }>>` → `confirmDeletion(input: { token: string; otpCode: string }): Promise<Result<void>>`
- `interface DataRequest { id: string; kind: 'access' | 'rectification' | 'export' | 'erasure' | 'restriction' | 'objection'; receivedAt: string; dueAt: string; status: 'open' | 'done' | 'overdue'; evidenceUrl: string | null }`
- `data-testid`: `account-export-button`, `account-delete-button`, `delete-confirm-input`, `delete-confirm-otp`.
- Zasada wiążąca: żądanie usunięcia nie może być wykonane jednym kliknięciem i nie może być wykonane przez nikogo innego niż właściciela konta (lub administratora technicznego w procedurze awaryjnej, z wpisem do rejestru).

**Testy (obowiązkowe):**
- `tests/integration/gdpr/rights.spec.ts`: (a) eksport zawiera wszystkie rekordy właściciela i **ani jednego** rekordu innego użytkownika (asercja na identyfikatory); (b) usunięcie po dwóch krokach usuwa rekord `users` i powiązane, a liczba uczestników pielgrzymki w statystyce pozostaje niezmieniona; (c) po usunięciu logowanie tym samym adresem tworzy **nowe** konto bez śladu poprzedniego (asercja na brak `participants`); (d) wnioski po terminie mają status `overdue`.
- Test negatywny (obowiązkowy): użytkownik A nie może wyeksportować ani usunąć danych użytkownika B (`403`/`404` i brak danych w odpowiedzi); próba usunięcia po samym kroku 1 nie zmienia bazy.
- `apps/web/src/features/account/__tests__/deleteAccount.spec.ts`: dialog wymaga przepisania adresu i kodu OTP; anulowanie nie wysyła żądania; po sukcesie sesja jest czyszczona i użytkownik widzi ekran wylogowania.
- Komenda: `npm run test:integration -- gdpr`, `npm run test -w @ordynariat/web -- deleteAccount`.

**Kryteria akceptacji:**
- [ ] Użytkownik widzi i eksportuje wyłącznie własne dane (dowód: test negatywny A/B).
- [ ] Usunięcie konta wymaga dwóch kroków i nie da się go wykonać jednym kliknięciem.
- [ ] Statystyki po usunięciu nie pozwalają zidentyfikować osoby.
- [ ] Każdy wniosek ma termin 30 dni i jest widoczny w rejestrze (także ten złożony telefonicznie przez organizatora).
- [ ] Eksport i usunięcie są zalogowane w `access_logs`.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- gdpr` → wklejony wynik.
- Zrzut ekranu pobranego pliku JSON (2–3 pierwsze klucze, dane przykładowe).
- Zrzut ekranu dialogu potwierdzenia z oboma krokami.
- Wklejony wiersz `access_logs` po eksporcie i po usunięciu.

**ADR:** ADR-0010 pkt 5 (prawa użytkownika realizowane w UI), pkt 8 (twarde usunięcie tylko dla realizacji prawa do usunięcia — `model-danych.md` § 1 pkt 8), `rodo.md` § 6 (zakres praw i termin 30 dni), ADR-0003 (ponowne uwierzytelnienie kodem OTP).
**Ryzyka / uwagi:** Usunięcie konta jest nieodwracalne — jedynym zabezpieczeniem przed pomyłką jest dwuetapowe potwierdzenie i wpis w rejestrze; nie dodawaj „miękkiego" usuwania bez decyzji człowieka. Eksport zawiera dane osobowe w pliku na urządzeniu użytkownika — poinformuj o tym w UI (nie zapisuj pliku automatycznie w chmurze). Rejestr wniosków sam jest zbiorem danych osobowych: retencja 24 miesiące (R-01 § 5).

## R-05 — Maskowanie danych osobowych i zakaz kodów OTP w logach

**Cel:** żaden log systemu — aplikacji, API PocketBase, Caddy ani skryptów operacyjnych — nie zawiera pełnego adresu e-mail, kodu OTP, identyfikatora `otpId`, tokenu sesji ani pełnego adresu IP; e-maile pojawiają się wyłącznie w postaci `j***@example.com`.

**Kontekst:** AGENTS.md § 5 zakazuje pełnych adresów e-mail w logach i kodów OTP „w logach, odpowiedziach API, telemetrii", a ADR-0010 pkt 9 doprecyzowuje: `request-otp` nie zwraca kodu nawet w trybie deweloperskim, a w dev kod trafia do konsoli serwera, nie do klienta. W prototypie nie ma ani jednego wywołania `console.*` (audyt poz. 18: brak jakiejkolwiek obserwowalności), więc nie ma czego maskować — trzeba to zaprojektować od zera i **udowodnić testem**, zanim pojawi się pierwszy log produkcyjny. E6 (T-08) testuje kontrakt OTP po stronie odpowiedzi; to zadanie pilnuje logów.

**Zależy od:** F-04, B-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/shared/src/logging/maskEmail.ts` | `maskEmail(email)` — czysta funkcja z testami |
| utwórz | `packages/shared/src/logging/redact.ts` | `redact(value)` — usuwa pola `password`, `token`, `otpId`, `otp`, `authorization` z obiektów logowanych |
| zmień | `packages/api-client/src/http.ts` | logowanie żądań/błędów wyłącznie przez `redact`; brak logowania ciał żądań z danymi osobowymi |
| utwórz | `apps/api/hooks/logging.pb.js` | nadpisanie logu błędów hooków: maskowanie adresów i kodów |
| zmień | `infra/caddy/Caddyfile` | format logu bez query stringów i bez nagłówka `Authorization`; poziom logu PocketBase |
| zmień | `eslint.config.js` | reguła `no-console` (błąd) z wyjątkiem jawnie wskazanych plików loggera |
| zmień | `docs/architecture/operacje.md` | sekcja „Jak czytać logi i czego w nich nie ma" |

**Jak to zrobić (kroki):**
1. `maskEmail('jan.kowalski+spam@example.com')` → `j***@example.com`. Zasady: zachowaj pierwszą literę części lokalnej i całą domenę; przy adresie jednoliterowym pokaż `*@example.com`; nie maskuj domeny, bo bez niej log jest bezużyteczny diagnostycznie. Adresy spoza `example.com` w testach nie występują (T-14).
2. `redact`: płytka kopia obiektu z usunięciem kluczy z listy (`password`, `passwordConfirm`, `token`, `otp`, `otpId`, `authorization`, `cookie`) oraz zamaskowaniem wartości wyglądających jak e-mail i jak 6-cyfrowy kod. Lista kluczy jest eksportowaną stałą (`REDACTED_KEYS`), żeby test mógł ją sprawdzić — nie ukrywaj jej w środku funkcji.
3. `apps/api/hooks/logging.pb.js`: hook `onRecordAuthRequest` i `onRecordRequestOTPRequest` — loguj wyłącznie wynik operacji, identyfikator rekordu i kod statusu; **nigdy** treść wiadomości, kod, `otpId` ani adres e-mail (użyj maskowania). Kody OTP nie mogą trafić też do `email_messages` (`model-danych.md` § 3.13: „Kody OTP NIE są tu zapisywane").
4. Caddy: usuń query stringi z logu dostępu (`log { output file ... format json }` z `format` bez `request>uri` albo z `uri query` wyłączonym) i nagłówek `Authorization`. Token w `localStorage` nie trafia do nagłówka adresu, ale może trafić do logu Caddy, jeśli frontend użyje go w URL — dlatego dodatkowo zakaz wysyłania tokenu w parametrze zapytania (test w `check-logs.mjs`).
5. ESLint `no-console`: błąd dla całego repozytorium poza `packages/shared/src/logging/**` i skryptami CLI w `scripts/**`. Logowanie produkcyjne idzie przez jedną funkcję (`logger.info/warn/error` w `packages/shared`), która sama przepuszcza dane przez `redact` — inaczej każdy nowy plik wymagałby pamiętania o maskowaniu.
6. Poziom logów PocketBase i Caddy ustaw na `info` w produkcji; `debug` wolno włączać wyłącznie lokalnie i wyłącznie na czas diagnostyki, o czym mówi `operacje.md` — z adnotacją, że w trybie `debug` nie wolno wysyłać żądań z prawdziwymi danymi.
7. `check-logs.mjs` (skrypt CI): przechodzi po plikach źródłowych i failuje, gdy znajdzie: wzorzec 6 cyfr w kontekście `otp`/`code` (poza testami i dokumentacją), `console.log(` z `email`/`phone`/`participant`, albo bezpośrednie użycie `console` poza listą dozwolonych plików.

**Kontrakt / interfejsy:**
- `maskEmail(email: string): string` — dla `null`/`''` zwraca `'***'`, nigdy nie rzuca.
- `redact<T>(value: T): unknown` — nie modyfikuje wejścia; dla obiektów zagnieżdżonych działa rekurencyjnie do głębokości 5.
- `REDACTED_KEYS: readonly string[]` — jedno źródło listy wrażliwych kluczy.
- Konwencja logu: `{ level, event, recordId, pilgrimageId, status, durationMs }` — pola dozwolone w logu produkcyjnym; brak pól `email`, `code`, `token`, `ip`.
- `data-testid` nie dotyczy; kontrakt jest po stronie kodu i testów.

**Testy (obowiązkowe):**
- `packages/shared/src/logging/__tests__/maskEmail.spec.ts`: (a) `jan@example.com` → `j***@example.com`; (b) `a@example.com` → `*@example.com`; (c) `jan.kowalski+tag@example.com` → `j***@example.com` (plus-adresowanie nie może odsłonić nazwiska); (d) `''`/`null` → `'***'` bez wyjątku.
- `packages/shared/src/logging/__tests__/redact.spec.ts`: obiekt z `password`, `token`, `otpId` i zagnieżdżonym e-mailem — po `redact` nie ma żadnej z tych wartości; wejście nie jest zmienione (asercja na oryginał).
- Test integracyjny `tests/integration/auth/logs-no-otp.spec.ts` (harness T-02): pełny przebieg `request-otp` + `auth-with-otp`, a następnie odczyt bufora logów kontenera API (`docker logs`) — asercja: brak 6-cyfrowego kodu, brak pełnego adresu, brak `otpId`. Test musi być w stanie failować: tymczasowe dodanie `console.log(code)` w hooku powoduje czerwony wynik (dowód wklejony w PR).
- Test negatywny: `check-logs.mjs` failuje na pliku fixture zawierającym `console.log(user.email)`.
- Komenda: `npm run test:unit -- logging`, `npm run test:integration -- logs-no-otp`, `node scripts/check-logs.mjs`.

**Kryteria akceptacji:**
- [ ] Po pełnym przepływie logowania w `docker logs api` i w logu Caddy nie ma kodu OTP, `otpId` ani pełnego adresu e-mail (dowód: wklejone fragmenty logów).
- [ ] Każdy e-mail w logu ma postać `j***@example.com`.
- [ ] Reguła ESLint `no-console` blokuje nowe logowanie poza loggerem (dowód: wynik `npm run lint` po celowym dodaniu `console.log`).
- [ ] Log Caddy nie zawiera query stringów ani nagłówka `Authorization`.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- logs-no-otp` → wklejony wynik oraz dwa fragmenty `docker logs` (przed zmianą z kodem, po zmianie bez kodu) — dowód, że test potrafi failować.
- Wklejony fragment formatu logu z `infra/caddy/Caddyfile`.
- Wynik `node scripts/check-logs.mjs`.

**ADR:** ADR-0010 pkt 9 (brak OTP i pełnych danych w logach, maskowanie), ADR-0003 pkt 10 (token w `localStorage` — wymóg CSP i braku logowania tokenów), AGENTS.md § 5.
**Ryzyka / uwagi:** Maskowanie jest ostatnią linią obrony, nie pierwszą — jeśli dane nie muszą trafić do logu, nie loguj ich wcale. Logi krążą po systemach monitoringu i backupach (D-11), więc wyciek jest trwały. Tryb `debug` PocketBase potrafi wypisać treść żądań: nie włączaj go na produkcji, a jeśli musisz — tylko na czas diagnostyki i bez prawdziwych danych. Nie loguj też skrótu IP z R-02 razem z identyfikatorem użytkownika (to de facto identyfikacja).

---

## R-06 — Nagłówki bezpieczeństwa: CSP bez `unsafe-inline` dla skryptów, HSTS, Permissions-Policy

**Cel:** każda odpowiedź z Caddy zawiera komplet nagłówków bezpieczeństwa — CSP bez `unsafe-inline` i `unsafe-eval` w dyrektywie `script-src`, HSTS z długim okresem, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` i `Permissions-Policy` — a aplikacja działa z tymi nagłówkami bez ani jednego naruszenia CSP.

**Kontekst:** ADR-0011 (rozbieżność 11) i recon § 6 pkt 11 wskazują token sesji w `localStorage` jako główne ryzyko XSS — mitygacją jest CSP „bez `unsafe-inline`", brak `v-html` (R-07) i przegląd zależności (R-12). D-04 (E7) tworzy Caddyfile z bazowymi nagłówkami i blokadą panelu `/_/`; to zadanie **domyka** CSP, dodaje testy regresji i dokumentuje jawnie przyjęty wyjątek dla stylów. Wymóg `X-Frame-Options` i `Permissions-Policy` nie występuje w ADR-0009 — jest wymogiem tego epiku (ochrona przed clickjackingiem i dostępem do urządzeń).

**Zależy od:** D-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `infra/caddy/Caddyfile` | blok `header` z pełnym zestawem nagłówków dla `/`, `/admin/*` i `/api/*` |
| utwórz | `tests/e2e/security-headers.spec.ts` | test nagłówków i braku naruszeń CSP na trasach krytycznych |
| utwórz | `docs/architecture/bezpieczenstwo.md` | tabela nagłówków, uzasadnienie wyjątków, lista dyrektyw i plan ich zaostrzenia |
| zmień | `apps/web/index.html` | usunięcie wszelkich skryptów inline i atrybutów `on*` (warunek CSP bez `unsafe-inline`) |
| zmień | `docs/architecture/rodo.md` | § 7: potwierdzenie szyfrowania w tranzycie i polityki nagłówków |

**Jak to zrobić (kroki):**
1. CSP dla aplikacji pielgrzyma: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.tile.openstreetmap.org; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; worker-src 'self'`.
   Uzasadnienie wyjątku: Vuetify 4 i Leaflet wstrzykują style w runtime, więc `style-src` bez `'unsafe-inline'` złamie wygląd mapy i motywu. Wyjątek dotyczy **wyłącznie stylów** — `script-src` nie zawiera ani `'unsafe-inline'`, ani `'unsafe-eval'`. Zaostrzenie (nonce/hash dla stylów) wymaga nowego ADR-a i jest wpisane do `docs/architecture/bezpieczenstwo.md` jako dług.
2. `img-src` musi zawierać domenę kafelków mapy (F-17 używa OpenStreetMap) — bez tego mapa przestanie się renderować. Jednocześnie odnotuj w `bezpieczenstwo.md` i w rejestrze RODO, że pobranie kafelka ujawnia dostawcy adres IP użytkownika; jeśli to nieakceptowalne, alternatywą jest proxy kafelków (wtedy `img-src 'self'` i brak transferu poza EOG) — decyzja należy do człowieka, więc zgłoś ją, nie rozstrzygaj sam.
3. `X-Frame-Options: DENY` (nagłówek historyczny, uzupełnia `frame-ancestors 'none'` — wymóg tego zadania), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (ADR-0003 § 8 wskazuje wyciek adresu w nagłówku `Referer` jako ryzyko linków — kod w treści e-maila go nie generuje, ale nagłówek i tak zaostrzamy), `Permissions-Policy: geolocation=(self), camera=(), microphone=(), payment=()` (geolokalizacja jest funkcją mapy, pozostałe nie są używane), `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`.
4. `X-Robots-Tag: noindex` dla `/admin/*` — panel organizatora nie ma prawa trafić do wyszukiwarek (nie zastępuje uwierzytelniania, ale usuwa przypadkowe indeksowanie).
5. Panel `/_/`: `respond 404` realizuje D-04; w tym zadaniu dodaj test, że po zmianie CSP panel nadal zwraca 404 (a nie 403 z informacją o istnieniu).
6. Sprawdź, że żaden skrypt nie jest inline: usuń z `index.html` wszystkie `<script>` bez `src` i atrybuty `onclick`/`onload`; przy budowaniu PWA Workbox wstrzykuje skrypt rejestrujący — jeśli jest inline, przełącz rejestrację na plik (`registerServiceWorker.ts`, E4 P-01) albo dodaj hash tylko dla tego jednego fragmentu i udokumentuj go.
7. `tests/e2e/security-headers.spec.ts`: dla tras `/`, `/logowanie`, `/admin/`, `/api/health` pobierz nagłówki i porównaj z oczekiwanym zbiorem; osobny przypadek: brak `script-src 'unsafe-inline'` i brak `'unsafe-eval'` w całym łańcuchu (asercja na brak podciągu). Dodatkowo zbierz naruszenia CSP: `page.on('console')` — każdy komunikat zawierający `Content Security Policy` failuje test.
8. Uruchom pełny zestaw E2E (T-10–T-12) z nowymi nagłówkami — CSP łamie aplikacje najczęściej w miejscach, których nikt nie testuje (Web Share, clipboard, Service Worker). Jeśli coś padnie, popraw kod aplikacji, a nie dyrektywę (z jednym wyjątkiem: `worker-src` dla service workera).
9. `docs/architecture/bezpieczenstwo.md`: tabela „nagłówek → wartość → przed czym chroni → dlaczego taka wartość", lista wyjątków z terminem przeglądu, instrukcja weryfikacji jedną komendą (`curl -I`).

**Kontrakt / interfejsy:**
- Oczekiwany zbiór nagłówków jest zdefiniowany raz w `tests/e2e/security-headers.spec.ts` jako stała `EXPECTED_HEADERS` — nie powielaj wartości w dokumencie i w teście (rozjazd = cichy błąd).
- `curl -sI https://<domena>/ | Select-String "content-security-policy|strict-transport|x-frame|permissions-policy|referrer-policy"` — komenda dowodowa.
- Zasada wiążąca: żadna dyrektywa CSP nie może zawierać `unsafe-inline` w `script-src` ani `unsafe-eval` w żadnej dyrektywie; każdy wyjątek wymaga wpisu w `bezpieczenstwo.md` z uzasadnieniem i terminem przeglądu.

**Testy (obowiązkowe):**
- `tests/e2e/security-headers.spec.ts`: (a) wszystkie nagłówki obecne na `/` i `/admin/`; (b) HSTS z `max-age` ≥ 31536000 i z `includeSubDomains`; (c) `script-src` bez `unsafe-inline` i bez `unsafe-eval`; (d) zero komunikatów o naruszeniu CSP na trasach `/`, `/logowanie`, `/plan`, `/spiewnik`, `/mapa`, `/admin/uczestnicy`; (e) panel `/_/` zwraca 404.
- Test negatywny: test failuje, gdy do CSP dołożymy `'unsafe-inline'` w `script-src` (dowód: wklejony czerwony przebieg z próby).
- Test regresji mapy: kafelki ładują się (domena w `img-src`), a jednocześnie żaden inny zewnętrzny origin nie jest dozwolony.
- Komenda: `npx playwright test tests/e2e/security-headers.spec.ts`.

**Kryteria akceptacji:**
- [ ] `script-src` nie zawiera `unsafe-inline` ani `unsafe-eval`; wyjątek w `style-src` jest udokumentowany (dowód: `curl -I` + wpis w `bezpieczenstwo.md`).
- [ ] HSTS, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` i `Permissions-Policy` są obecne na wszystkich trasach.
- [ ] Aplikacja działa z CSP bez naruszeń (dowód: przebieg E2E bez komunikatów CSP).
- [ ] Panel `/_/` zwraca 404 również po zmianach nagłówków.
- [ ] Ryzyko transferu IP do dostawcy kafelków mapy jest zapisane w rejestrze RODO (R-01).

**Dowód wykonania (wymagany w PR):**
- `curl -I https://<domena>/` → wklejone nagłówki (bez sekretów).
- `npx playwright test tests/e2e/security-headers.spec.ts` → wklejony wynik.
- Wklejony fragment `bezpieczenstwo.md` z tabelą nagłówków i uzasadnieniem wyjątku dla `style-src`.

**ADR:** ADR-0011 (rozbieżność 7 i ryzyko 11: panel `/_/`, CSP jako mitygacja XSS), ADR-0009 pkt 6 (Caddy i nagłówki), ADR-0010 pkt 8 (HTTPS wymuszony), ADR-0003 pkt 10 (token w `localStorage`).
**Ryzyka / uwagi:** CSP łamie funkcje w sposób, który ujawnia się dopiero w produkcji (Web Share, clipboard, Service Worker, Leaflet) — dlatego test naruszeń jest obowiązkowy, a nie opcjonalny. Wyjątek dla `style-src 'unsafe-inline'` jest realnym osłabieniem (atakujący może wstrzyknąć style), ale nie pozwala wykonać skryptu; nie rozszerzaj go na `script-src` „na chwilę". Kafelki mapy to transfer adresu IP do podmiotu trzeciego — jeśli człowiek zdecyduje o self-hostingu kafelków, wymaga to nowego ADR-a (nowa zależność infrastrukturalna).

---

## R-07 — Ochrona przed XSS: escapowanie popupów mapy, zakaz `v-html`, sanityzacja treści z edytora

**Cel:** żadna treść pochodząca od użytkownika lub organizatora nie jest wstawiana do DOM jako HTML: popupy Leaflet są escapowane, pole typu `editor` (opis pielgrzymki) jest sanityzowane przy zapisie i przy odczycie, a `v-html` jest zablokowane regułą lintera.

**Kontekst:** audyt frontendu (poz. 15) wskazuje konkretną powierzchnię ataku: `MapView.vue:44-45,55,63` składa HTML przez interpolację pól `title`, `desc`, `place`, `time` i wstrzykuje go przez `bindPopup` — „dziś dane są statyczne, ale po podłączeniu panelu admina/PocketBase to **stored XSS**". AGENTS.md § 5 i § 8.1 zakazują `v-html` na treści użytkownika, a E2 (F-14) już odkłada renderowanie modlitw bez `v-html` („żadnego `v-html` … R-07"). Realne źródła HTML w modelu: `pilgrimages.description` (typ `editor` — rich text z panelu) oraz treści pieśni i modlitw wgrywane przez organizatora; wszystko to trafia do przeglądarek pielgrzymów i organizatorów.

**Zależy od:** F-17, F-14

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/ui/src/utils/sanitizeHtml.ts` | `sanitizeRichText(html)` z białą listą tagów i atrybutów |
| utwórz | `packages/ui/src/utils/escapeText.ts` | `escapeHtml(text)` dla interpolacji w popupach Leaflet |
| zmień | `apps/web/src/features/map/**` | popupy budowane z `escapeHtml`, bez konkatenacji HTML z danych |
| zmień | `apps/admin/src/features/content/**` | sanityzacja `description` i treści pieśni/modlitw **przed** zapisem do bazy |
| zmień | `eslint.config.js` | reguła `vue/no-v-html` jako błąd w całym repozytorium |
| utwórz | `tests/unit/xss/sanitize.spec.ts` | testy ładunków XSS |
| utwórz | `tests/e2e/xss.spec.ts` | zapis ładunku przez panel i próba wykonania w aplikacji |
| zmień | `docs/architecture/bezpieczenstwo.md` | sekcja „Powierzchnie XSS i sposób ich zamknięcia" |

**Jak to zrobić (kroki):**
1. Wybierz jedną bibliotekę sanityzującą (rekomendacja: `DOMPurify` — dojrzała, aktywnie utrzymywana, działa w przeglądarce i w Node) i uzasadnij ją w opisie PR trzema pytaniami z AGENTS.md § 7. Jeśli chcesz uniknąć zależności: własny parser HTML to **zły pomysł** (łatwo o obejście) — w tym przypadku nowa zależność jest uzasadniona i ta decyzja musi być jawnie opisana, bo dotyczy bezpieczeństwa.
2. `sanitizeRichText`: biała lista tagów (`p`, `br`, `strong`, `em`, `ul`, `ol`, `li`, `h2`, `h3`, `a`, `blockquote`) i atrybutów (`href` tylko dla `http`/`https`/`mailto`, `target` z wymuszonym `rel="noopener noreferrer"`); usuwaj `<script>`, `<style>`, `<iframe>`, wszystkie atrybuty `on*` oraz adresy `javascript:`/`data:` w `href` i `src`.
3. Sanityzacja **przy zapisie** (panel, E3-08/E3-09) i **przy odczycie** (render w aplikacji) — podwójna, bo dane mogły trafić do bazy przed wprowadzeniem walidacji, a bazy nie da się „zaufać" po imporcie (B-12). Zapisz w bazie wersję po sanityzacji, żeby nie przechowywać ładunków.
4. Popupy Leaflet: nie składaj HTML-a z danych. Użyj `document.createElement('div')` + `textContent` i przekaż element do `bindPopup` (Leaflet przyjmuje `HTMLElement`). Jeśli musisz złożyć HTML, użyj `escapeHtml` na **każdym** polu. To samo dotyczy treści pieśni, tytułów wydarzeń i opisów punktów mapy.
5. ESLint: `vue/no-v-html` = `error`. Jedyny dopuszczalny wyjątek to wyrenderowany wynik `sanitizeRichText` w komponencie `RichText.vue` — wyjątek musi być lokalny (`eslint-disable-next-line` z komentarzem wyjaśniającym), a nie globalny.
6. Testy ładunków (minimum 8): `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `<svg/onload=alert(1)>`, `javascript:alert(1)` w `href`, `<a href="data:text/html,...">`, `<iframe src="...">`, `<style>body{display:none}</style>`, ładunek w atrybucie `title`. Każdy przypadek: po sanityzacji nie ma skryptu ani atrybutu zdarzeniowego.
7. Test E2E `xss.spec.ts`: przez panel wstaw ładunek do `description` pielgrzymki i do treści modlitwy; następnie otwórz widok pielgrzyma i popup mapy. Asercja: brak dialogu (`page.on('dialog')` musi nie wystąpić), ładunek widoczny jako tekst, treść strony niezmieniona.
8. Sprawdź, że żadne dane z `localStorage`/IndexedDB (kolejka zapisów P-04, szkic F-10) nie są renderowane bez escapowania — to drugie, rzadziej pamiętane źródło.

**Kontrakt / interfejsy:**
- `sanitizeRichText(html: string): string` — zwraca HTML bezpieczny do wstawienia wyłącznie przez komponent `RichText.vue`; nigdy nie rzuca.
- `escapeHtml(text: string): string` — zamienia `& < > " '` na encje; używane przy każdej interpolacji do HTML.
- `interface RichTextProps { html: string; }` — komponent `RichText.vue` jest **jedynym** miejscem w repozytorium używającym `v-html`, zawsze na wyniku `sanitizeRichText`.
- Zasada wiążąca: żaden komponent poza `RichText.vue` nie może używać `v-html`; żadna wartość z API nie może trafić do `bindPopup` bez escapowania.

**Testy (obowiązkowe):**
- `tests/unit/xss/sanitize.spec.ts`: osiem ładunków z kroku 6 + przypadki poprawne (akapit z `<strong>`, lista, link z `rel`) — test sprawdza, że dobra treść **nie** jest niszczona (zbyt agresywna sanityzacja to też błąd).
- `packages/ui/src/utils/__tests__/escapeText.spec.ts`: znaki specjalne, encje już zaszyfrowane (podwójne escapowanie), `null`/`''`.
- `tests/e2e/xss.spec.ts`: brak `dialog` po wejściu na widok z ładunkiem w opisie wydarzenia i w popupie mapy.
- Test regresji lintera: plik fixture z `v-html` powoduje błąd `npm run lint` (dowód: wklejony wynik).
- Test negatywny: wstrzyknięcie `v-html` z ładunkiem do komponentu powoduje czerwony przebieg testu E2E (pojawia się `dialog`) — dowód, że bramka wykrywa regresję ochrony przed XSS.
- Test negatywny: wstrzyknięcie `v-html` z ładunkiem do komponentu powoduje czerwony przebieg testu E2E (pojawia się `dialog`) — dowód, że bramka wykrywa regresję ochrony przed XSS.
- Komenda: `npm run test:unit -- sanitize`, `npx playwright test tests/e2e/xss.spec.ts`.

**Kryteria akceptacji:**
- [ ] W repozytorium nie ma `v-html` poza komponentem `RichText.vue` (dowód: wynik `grep`).
- [ ] Osiem ładunków XSS jest neutralizowanych, a poprawna treść pozostaje nienaruszona.
- [ ] Popupy mapy są budowane bez składania HTML z danych.
- [ ] Dane zapisane w bazie przed wprowadzeniem sanityzacji są bezpieczne przy odczycie (podwójna sanityzacja).
- [ ] `npm run lint` failuje przy dodaniu `v-html`.

**Dowód wykonania (wymagany w PR):**
- `npm run test:unit -- sanitize` → wklejony wynik z liczbą ładunków.
- `npx playwright test tests/e2e/xss.spec.ts` → wklejony wynik.
- Zrzut ekranu popupu mapy z treścią zawierającą `<b>` i ładunek — widoczną jako tekst.
- Wklejony fragment `eslint.config.js` z regułą `vue/no-v-html`.

**ADR:** ADR-0010 (bezpieczeństwo aplikacji w rejestrze), ADR-0003 pkt 10 (XSS = przejęcie sesji z `localStorage`), AGENTS.md § 5 i § 8.1 (zakaz `v-html` na treści użytkownika), audyt `docs/recon/01-frontend-audit.md` poz. 15.
**Ryzyka / uwagi:** Sanityzacja przy zapisie bez sanityzacji przy odczycie nie chroni danych historycznych ani importowanych — trzymaj oba miejsca. Nie używaj „własnej" listy dozwolonych tagów bez testów; każdy nowy tag (np. `table` dla planu) rozszerza powierzchnię ataku i wymaga przypadku testowego. Rich text w bazie to dług: docelowo lepiej przechowywać markdown i renderować go przez komponent, co wymaga decyzji człowieka i nowego ADR-a (N-08).

---

## R-08 — Ochrona OTP przed nadużyciem: limiter IP i monitoring

**Cel:** wbudowany limiter żądań PocketBase jest włączony i dostrojony dla tras `request-otp` i `auth-with-otp`, limity per e-mail z B-08 działają razem z nim, a nadużycie (masowe żądania, zgadywanie kodów) jest wykrywane i zgłaszane, zanim zablokuje normalnych użytkowników dzielących jedno WiFi.

**Kontekst:** ADR-0011 pkt 4 opisuje podział: limiter wbudowany (kluczowany po adresie IP) jest **domyślnie wyłączony** i musi zostać włączony (20 żądań/h na IP), limity „per e-mail" (1/60 s, 5/h) realizuje hook B-08, a limit 5 prób na kod / 180 s jest zahardkodowany w rdzeniu i nie da się go zmienić. recon § 6 pkt 3 ostrzega, że limiter działa **przed** naszym hookiem, więc zbyt restrykcyjne progi zablokują wszystkich pielgrzymów w jednej sieci NAT — „pielgrzymi często dzielą jedno WiFi". E6 (T-08) sprawdza kontrakt OTP; to zadanie odpowiada za ochronę przed nadużyciem i za to, żeby zabezpieczenie nie zabiło normalnego ruchu.

**Zależy od:** B-08, B-07, T-08

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/migrations/**` (migracja ustawień) | `RateLimits.Enabled = true` + reguły `*:requestOTP` i `*:authWithOTP` |
| utwórz | `apps/api/hooks/otp_abuse.pb.js` | licznik nieudanych prób per e-mail i per IP, wpis do logu zdarzeń bezpieczeństwa |
| zmień | `README.md` / `.env.example` | udokumentowane progi (`OTP_MAX_PER_IP_PER_HOUR`, `OTP_COOLDOWN_SECONDS`) i sposób ich zmiany |
| utwórz | `tests/integration/otp/abuse.spec.ts` | testy progów: 21. żądanie → 429, NAT, kody 5/180 s |
| zmień | `docs/architecture/operacje.md` | § 5: alert „nadużycie OTP" i procedura reakcji; § 7: wpis „429 dla całej grupy" już istnieje — rozszerz o progi |

**Jak to zrobić (kroki):**
1. Włącz limiter w ustawieniach PocketBase migracją (nie klikaniem w panelu): `RateLimits.Enabled = true`, reguła `*:requestOTP` = 20 żądań / 3600 s, reguła `*:authWithOTP` = 30 żądań / 3600 s (limit na próby wpisania kodu jest osobny i zahardkodowany — nie duplikuj go). Zapisz wartości w `.env.example` jako domyślne i skomentuj, że zmiana progu to zmiana migracji, nie „ustawienie w panelu" (ADR-0002 pkt 3).
2. Ustal świadomy kompromis dla NAT: 20/h na IP przy grupie 30 osób w jednym autokarze oznacza, że pierwsze 20 żądań przejdzie, a kolejne dostaną 429. Dlatego: (a) UI pokazuje cooldown 60 s i nie pozwala klikać „wyślij ponownie" (F-07), (b) organizator przed wyjazdem prosi uczestników o zalogowanie się w domu, (c) w `operacje.md` jest zapisana procedura „429 dla całej grupy” z rozwiązaniem polegającym na czasowym poluzowaniu progu IP **i** pozostawieniu limitów per e-mail. Nie wyłączaj limitera „na wyjazd".
3. `otp_abuse.pb.js`: licz nieudane próby `auth-with-otp` per e-mail i per IP w oknie 1 h; po przekroczeniu progu (domyślnie 15 nieudanych) zapisz zdarzenie bezpieczeństwa (`security_events`: typ `otp_abuse`, licznik, okno czasu, bez kodu i bez pełnego e-maila — maskowany, R-05) i wyślij alert do odbiorcy z D-15.
4. Nie loguj kodu ani `otpId` w zdarzeniach bezpieczeństwa (R-05). Identyfikacja: maskowany e-mail + skrót IP.
5. Monitoring: dodaj do tabeli alertów (D-15) pozycję „liczba żądań OTP na IP > 100/h" oraz „liczba nieudanych weryfikacji OTP > 20/h" — bez tego nadużycie jest widoczne dopiero wtedy, gdy zablokuje użytkowników.
6. Test NAT: dwa konta z tego samego IP logują się w ciągu minuty → oba dostają kod (żadne nie jest blokowane przez limiter). Test masowy: 21. żądanie z tego samego IP → `429` z nagłówkiem `Retry-After`.
7. Test zahardkodowanego limitu prób: sześć prób wpisania błędnego kodu na jeden kod → szósta odrzucona; komunikat w UI mówi wprost, że trzeba wysłać nowy kod (ADR-0011 pkt 4, `model-danych.md` § 3.13.1: „UI nie może pozwolić na szóstą próbę bez ponownego wysłania kodu").
8. Udokumentuj w `operacje.md` § 7 tabelę progów i to, że są one kompromisem między ochroną a wygodą — z odwołaniem do ADR-0011 pkt 4.

**Kontrakt / interfejsy:**
- Ustawienia: `RateLimits.Enabled = true`, reguły `{ label: '*:requestOTP', maxRequests: 20, duration: 3600 }`, `{ label: '*:authWithOTP', maxRequests: 30, duration: 3600 }`.
- Zmienne środowiskowe (dokumentacja, nie kod): `OTP_MAX_PER_IP_PER_HOUR=20`, `OTP_MAX_PER_EMAIL_PER_HOUR=5` (B-08), `OTP_COOLDOWN_SECONDS=60`, `OTP_ATTEMPT_LIMIT=5` (wartość tylko do wyświetlenia w UI — nie konfigurowalna).
- `interface SecurityEvent { type: 'otp_abuse' | 'otp_lockout'; emailMasked: string; ipHash: string; count: number; windowSeconds: number; occurredAt: string }`
- Zasada wiążąca: każda zmiana progu limitera przechodzi przez migrację i test integracyjny; zmiana „w panelu" jest incydentem procesu (ADR-0002 pkt 3).

**Testy (obowiązkowe):**
- `tests/integration/otp/abuse.spec.ts`: (a) 20 żądań z jednego IP przechodzi, 21. → `429`; (b) dwa różne adresy e-mail z tego samego IP w ciągu minuty — oba dostają kod; (c) 6. próba wpisania kodu → odrzucona, a UI pokazuje komunikat o ponownej wysyłce (asercja na treść `pl.json` w teście komponentu); (d) 16 nieudanych prób → wpis `security_events` z typem `otp_abuse`; (e) po udanym logowaniu licznik nieudanych prób dla tego adresu spada do zera.
- Test negatywny: w zdarzeniu bezpieczeństwa nie ma pełnego adresu e-mail ani kodu (asercja na cały JSON).
- Test regresji: wyłączenie limitera w migracji powoduje czerwony test (a) — dowód, że test wykrywa regresję bezpieczeństwa.
- Komenda: `npm run test:integration -- abuse`.

**Kryteria akceptacji:**
- [ ] Wbudowany limiter jest włączony w migracji i pokryty testem (20/h na IP).
- [ ] Dwóch użytkowników za jednym NAT-em może się zalogować (test NAT przechodzi).
- [ ] Szósta próba wpisania kodu jest odrzucana, a UI nie pozwala na nią bez nowej wysyłki.
- [ ] Nadużycie generuje zdarzenie bezpieczeństwa i alert — bez kodu i bez pełnych adresów.
- [ ] Progi są udokumentowane w `operacje.md` wraz z procedurą „429 dla całej grupy".

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- abuse` → wklejony wynik.
- Wklejona migracja z ustawieniami limitera.
- Wklejony fragment `operacje.md` z tabelą progów i procedurą reakcji na 429.

**ADR:** ADR-0011 pkt 4 (podział limitów: wbudowany per IP + własne hooki per e-mail + zahardkodowane 5/180 s), ADR-0003 pkt 5 (limity jako wymaganie, nie opcja), `model-danych.md` § 3.13.1 (zachowanie OTP wpływające na UX).
**Ryzyka / uwagi:** Nadmiernie restrykcyjny limit IP jest realnym ryzykiem operacyjnym — zablokowanie autokaru pielgrzymów w dniu wyjazdu jest gorsze niż spam w endpoint OTP. Progi są kompromisem i muszą być zapisane razem z uzasadnieniem. Nie przenoś limitów do kodu klienta — wszystko, co klient może obejść, nie jest zabezpieczeniem (E3-02, „Ryzyka": guard kliencki nie jest zabezpieczeniem).

---

## R-09 — Brak enumeracji kont: identyczna odpowiedź `request-otp`

**Cel:** odpowiedź na `request-otp` jest identyczna — status, ciało, nagłówki i rozkład czasu — niezależnie od tego, czy adres istnieje w systemie; nie istnieje żaden endpoint ani komunikat, który pozwala sprawdzić, kto ma konto.

**Kontekst:** ADR-0003 pkt 6 wymaga braku enumeracji i zakazuje osobnego endpointu „sprawdź, czy konto istnieje". recon § 6 pkt 5 pokazuje, że sprawa nie jest rozstrzygnięta: dla nieistniejącego adresu kod zwraca 200 z **losowym** `otpId`, ale w tej samej gałęzi handler zwraca też błąd — „status i ciało mogą się różnić … wymaga testu integracyjnego". E6 (T-08) sprawdza, że odpowiedź nie zawiera kodu ani informacji o istnieniu konta, i wprost odsyła pełny test enumeracji tutaj (`E6-jakosc-testow.md`, T-08 krok 6: „pełny test enumeracji jest w R-09"). To zadanie domyka lukę **pomiarem**, a nie założeniem.

**Zależy od:** B-07, T-08

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/integration/auth/no-enumeration.spec.ts` | porównanie statusu, ciała, nagłówków i czasu dla obu przypadków |
| utwórz | `apps/api/hooks/otp_response.pb.js` | (warunkowo) ujednolicenie odpowiedzi, jeśli test wykaże różnicę |
| zmień | `docs/architecture/rodo.md` | § 7: potwierdzenie braku enumeracji z linkiem do testu |
| zmień | `apps/web/src/features/auth/**` | komunikat po wysłaniu kodu identyczny dla obu przypadków („Jeśli adres istnieje, wysłaliśmy kod") |

**Jak to zrobić (kroki):**
1. Zbierz próbki: po 20 żądań `POST /api/collections/users/request-otp` dla adresu istniejącego (`istniejacy@example.com`) i nieistniejącego (`nieistnieje@example.com`), z tego samego IP i z odstępem, który nie łamie limitów z R-08. Zapisz dla każdej: kod statusu, ciało (JSON), istotne nagłówki (`Content-Type`, `Content-Length`), czas odpowiedzi w ms.
2. Asercje twarde: identyczny kod statusu, identyczny zbiór kluczy w ciele, brak pola z kodem, brak pola informującego o istnieniu konta, identyczny `Content-Type`. `otpId` **może** się różnić wartością (jest losowy dla nieistniejącego adresu) — ale musi być obecny w obu przypadkach albo w żadnym; różnica w obecności klucza jest wyciekiem.
3. Asercja czasowa: porównaj mediany (`median`) z 20 próbek — jeśli różnica przekracza 50 ms, test failuje. Uwaga: to nie jest test statystyczny „na sztywno" — oprócz mediany porównaj kwartyle; jeśli rozrzut jest duży (CI, zimny start), powtórz pomiar po rozgrzewce (pierwsze 3 żądania odrzuć). Zapisanie surowych 40 pomiarów w artefakcie PR jest częścią dowodu.
4. Jeśli różnica występuje: `otp_response.pb.js` nadpisuje odpowiedź tak, aby dla nieistniejącego adresu zwracała dokładnie ten sam kształt (z losowym `otpId`) i **nie** zwracała błędu po wysłaniu nagłówków; po zmianie powtórz pomiar (test musi przejść, a nie zostać poluzowany).
5. Sprawdź zachowanie dla kont o innych stanach: konto istniejące, ale niezweryfikowane, konto z rolą `admin`, konto usunięte (po R-04), adres zapisany wielkimi literami (`Jan@Example.com`). Wszystkie muszą dać identyczną odpowiedź — w szczególności nie mogą ujawniać roli (organizator nie może być „namierzalny" przez atakującego).
6. Analogiczny test dla `auth-with-otp`: komunikat błędu nie może różnicować „nie ma takiego użytkownika" od „zły kod" — oba przypadki zwracają ten sam komunikat (`Invalid credentials`) i ten sam kod statusu.
7. UI: komunikat po wysłaniu kodu jest identyczny dla obu przypadków i nie potwierdza istnienia konta („Jeśli ten adres jest w systemie, wysłaliśmy na niego kod"). Test komponentu sprawdza brak dwóch wariantów komunikatu.
8. Dopisz wynik pomiaru do `rodo.md` § 7 jako potwierdzony środek („brak enumeracji — test `no-enumeration.spec.ts`, mediana różnicy X ms") i podaj datę pomiaru.

**Kontrakt / interfejsy:**
- `interface OtpResponseSample { status: number; bodyKeys: string[]; hasCode: boolean; hasOtpId: boolean; durationMs: number; contentType: string }`
- `compareResponses(existing: OtpResponseSample[], missing: OtpResponseSample[], toleranceMs = 50): { ok: boolean; reasons: string[] }` — czysta funkcja, testowana jednostkowo.
- Zasada wiążąca: żaden endpoint publiczny nie może różnicować odpowiedzi ze względu na istnienie rekordu; zakaz dodawania endpointu „sprawdź konto" (także „na potrzeby organizatora" — organizator używa panelu z rolą `admin`, E3-11).

**Testy (obowiązkowe):**
- `tests/integration/auth/no-enumeration.spec.ts`: (a) identyczny status i zbiór kluczy dla 20+20 próbek; (b) różnica median ≤ 50 ms; (c) brak kodu w obu przypadkach; (d) identyczne zachowanie dla adresu z wielką literą i dla konta usuniętego; (e) `auth-with-otp` zwraca ten sam komunikat dla nieistniejącego użytkownika i błędnego kodu.
- Test jednostkowy `compareResponses`: wykrywa różnicę statusu, różnicę kluczy, obecność kodu i przekroczenie tolerancji czasu; nie zgłasza fałszywego alarmu przy różnicy 20 ms.
- Test negatywny (dowód, że test działa): dodanie do hooka gałęzi zwracającej `404` dla nieistniejącego adresu powoduje czerwony test.
- Komenda: `npm run test:integration -- no-enumeration`.

**Kryteria akceptacji:**
- [ ] Status, ciało i nagłówki odpowiedzi są identyczne dla adresu istniejącego i nieistniejącego (dowód: 40 surowych pomiarów w artefakcie).
- [ ] Różnica median czasu odpowiedzi ≤ 50 ms (dowód: tabela pomiarów).
- [ ] Komunikaty błędów `auth-with-otp` nie ujawniają, czy użytkownik istnieje.
- [ ] W repozytorium nie istnieje żaden endpoint sprawdzający istnienie konta.
- [ ] Wynik pomiaru jest zapisany w `rodo.md` § 7 z datą.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- no-enumeration` → wklejony wynik.
- Tabela 40 pomiarów (adres istniejący/nieistniejący: status, liczba kluczy, czas) lub link do artefaktu CI.
- Wklejony fragment `rodo.md` § 7 z potwierdzeniem środka.

**ADR:** ADR-0003 pkt 6 (identyczna odpowiedź, brak endpointu sprawdzającego konto), ADR-0011 pkt 5 (hook rejestracji — bez niego nie ma czego porównywać), recon § 6 pkt 5 (luka do rozstrzygnięcia testem).
**Ryzyka / uwagi:** Test czasowy jest z natury niestabilny w CI — dlatego mierzy medianę z odrzuceniem rozgrzewki i ma jawną tolerancję; nie „naprawiaj" go przez jej podniesienie do 500 ms (wtedy przestaje cokolwiek wykrywać). Enumeracja może też wyciekać przez inne endpointy (np. `users/request-password-reset` nie istnieje, bo nie ma haseł — sprawdź, że nie jest wystawiony) oraz przez czasy odpowiedzi ładowania panelu; to zadanie pokrywa przepływ OTP, a pełny przegląd powierzchni robi R-11.

## R-10 — Dostawca e-mail zgodny z RODO: SPF, DKIM, DMARC, umowa powierzenia

**Cel:** wybrać i uruchomić dostawcę wysyłki e-maili, który przetwarza dane w UE (albo na podstawie ważnych SCC), ma podpisaną umowę powierzenia przetwarzania, nie używa danych do trenowania modeli i pozwala wskazać region serwerów; skonfigurować SPF, DKIM i DMARC dla domeny nadawcy i udowodnić dostarczalność kodu OTP na czterech skrzynkach.

> **BLOKADA URUCHOMIENIA PRODUKCJI.** Bez tego zadania system nie może zostać wdrożony produkcyjnie: nie mamy podstawy prawnej do powierzenia danych osobowych (adresy e-mail uczestników) podmiotowi trzeciemu, a bez SPF/DKIM/DMARC kody logowania trafiają do spamu — czyli nikt się nie zaloguje.

**Kontekst:** ADR-0010 pkt 10 zakazuje transferu danych poza EOG i wymaga odnotowania wyboru dostawcy w `docs/architecture/`. `rodo.md` § 9 ma na dziś pustą tabelę dostawcy z adnotacją „na dziś: **nie wybrano dostawcy** — to blokada uruchomienia produkcji" i wskazuje to zadanie (`R-10`). ADR-0003 § 8 wymaga kodu w treści e-maila (nie linku) i informacji „jeśli to nie Ty, zignoruj". ADR-0003 „Negatywne" wprost wymienia zależność od dostarczalności jako główny koszt decyzji o OTP. `.env.example` przewiduje dwa warianty: SMTP (`SMTP_MODE=smtp`) i API transakcyjne (`MAIL_API_KEY`), a recon § 5 opisuje wariant API jako wymagający hooka `onMailerRecordOTPSend` i testu integracyjnego.

**Zależy od:** R-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/architecture/poczta.md` | decyzja o dostawcy, region, DPA, rekordy DNS, procedura weryfikacji |
| zmień | `docs/architecture/rodo.md` | § 9: wypełniona tabela dostawcy + odbiorca danych + podstawa transferu |
| zmień | `.env.example` | pełna lista zmiennych (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `MAIL_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME`) bez wartości |
| utwórz | `apps/api/hooks/mailer_api.pb.js` | (tylko wariant API) wysyłka przez HTTP + fallback na SMTP |
| zmień | `apps/api/migrations/**` | ustawienia SMTP/From w migracji (nie w panelu) + szablon OTP |
| utwórz | `tests/integration/mail/templates.spec.ts` | treść wiadomości: kod obecny, brak linku, stopka RODO |
| utwórz | `docs/architecture/poczta-dostarczalnosc.md` | protokół testu dostarczalności (4 skrzynki) z wynikami nagłówków |

**Jak to zrobić (kroki):**
1. Wybierz dostawcę i **udokumentuj decyzję** w `poczta.md` tabelą: kryterium → wymaganie → wartość u dostawcy → dowód (link do dokumentacji/umowy). Kryteria twarde z ADR-0010 pkt 10 i `rodo.md` § 9: (a) przetwarzanie w UE albo SCC, (b) umowa powierzenia podpisana **przed** uruchomieniem produkcji, (c) brak wykorzystywania danych do trenowania modeli, (d) region serwerów wskazywany w konfiguracji, (e) logi dostarczalności z retencją i możliwością eksportu.
2. Nie wpisuj do repozytorium żadnych danych z umowy zawierających dane osobowe stron (nazwiska, adresy) — w dokumencie podaj numer umowy, datę i miejsce przechowywania oryginału.
3. Skonfiguruj domenę nadawcy: SPF (`v=spf1 include:<dostawca> -all`), DKIM (klucz dostawcy, 2048 bitów, rotowany co 12 miesięcy — wpis do R-14), DMARC (`v=DMARC1; p=quarantine; rua=mailto:dmarc@<domena>; adkim=s; aspf=s`, po 4 tygodniach obserwacji przejdź na `p=reject`). Zapisz rekordy w `poczta.md` razem z datą weryfikacji.
4. Ustaw szablon OTP: kod w **treści** (nie link), nazwa pielgrzymki, informacja „jeżeli to nie Ty, zignoruj tę wiadomość", brak słów-spam-triggerów, brak załączników, `From` z własnej domeny (`MAIL_FROM`), `Reply-To` na adres organizatora. Szablon trzymaj w migracji jako ustawienie (`model-danych.md` § 1 pkt 1: schema wyłącznie migracjami).
5. Wariant API (jeśli wybrany): hook `onMailerRecordOTPSend` wysyła wiadomość przez HTTP i **nie** przepuszcza jej do SMTP; wymaga testu integracyjnego (bo nie ma oficjalnego przykładu — recon § 1 luka 6) oraz fallbacku: przy błędzie API wiadomość idzie przez SMTP, a zdarzenie trafia do `email_messages` ze statusem `failed` i liczbą prób.
6. `email_messages`: zapisuj wyłącznie stan dostarczenia (`to` maskowane w logach, `template`, `status`, `attempts`, `error`) — **nigdy** kod OTP (`model-danych.md` § 3.13).
7. Test dostarczalności (dowód wymagany): wyślij kod na cztery skrzynki: Gmail, Outlook, jedna polska (WP/Interia) i jedna firmowa; dla każdej zapisz: folder (inbox/spam), czas dostarczenia, wynik nagłówków `Authentication-Results` (`spf=pass`, `dkim=pass`, `dmarc=pass`). Wynik wklej do `poczta-dostarczalnosc.md`. Test wykonaj **przed** uruchomieniem produkcji i po każdej zmianie dostawcy lub rekordów DNS.
8. Zdarzenia pocztowe w monitoringu (D-15): pozycja „nieudane wysyłki > 5 w 15 min" już istnieje w `operacje.md` § 5 — dopisz, jak reagować (sprawdź status dostawcy, sprawdź zużycie limitu planu, przełącz na fallback SMTP).
9. Limit planu: policz szczytowy ruch (liczba logowań w dniu wyjazdu) i zapisz w `poczta.md`, czy plan go pokrywa. Przekroczenie limitu = brak logowania dla części uczestników, czyli awaria operacyjna, nie tylko kosztowa.

**Kontrakt / interfejsy:**
- Zmienne środowiskowe: `SMTP_MODE` (`smtp` | `api`), `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `MAIL_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME`, `MAIL_REGION`.
- `Mailer` (interfejs z ADR-0006 pkt 3) ma dwie implementacje: `SmtpMailer` i `ApiMailer`; w testach używamy `InMemoryMailer` — testy **nigdy** nie wysyłają prawdziwej wiadomości.
- Domena nadawcy jest **własna** (`noreply@<domena>`); używanie darmowej skrzynki jako nadawcy jest błędem (SPF/DKIM nie zadziałają spójnie).
- Zasada wiążąca: brak znacznika „umowa powierzenia podpisana: TAK + data" w `rodo.md` § 9 oznacza, że wdrożenie produkcyjne jest zablokowane.

**Testy (obowiązkowe):**
- `tests/integration/mail/templates.spec.ts`: (a) treść wiadomości zawiera kod (z atrapy `InMemoryMailer`); (b) treść **nie** zawiera żadnego adresu URL (zakaz linków — ADR-0003 § 8); (c) zawiera nazwę pielgrzymki i zdanie „jeżeli to nie Ty, zignoruj"; (d) w `email_messages` po wysyłce jest wpis bez kodu.
- Test konfiguracji: brak `SMTP_HOST`/`MAIL_FROM` przy starcie w trybie produkcyjnym powoduje **fail fast** z czytelnym komunikatem (a nie ciche odrzucanie wiadomości).
- Test fallbacku (wariant API): symulowany błąd HTTP dostawcy API → wiadomość wysłana przez SMTP, zdarzenie `failed` w `email_messages`, kod OTP nadal ważny (bo kod jest w bazie — ADR-0003 § 3).
- Test manualny (wymagany jako dowód, nie automat): tabela dostarczalności z czterema skrzynkami i nagłówkami uwierzytelnienia.
- Komenda: `npm run test:integration -- mail`.

**Kryteria akceptacji:**
- [ ] **BLOKADA:** w `rodo.md` § 9 jest wypełniona tabela dostawcy z datą podpisania umowy powierzenia; bez tego produkcja nie startuje.
- [ ] SPF, DKIM i DMARC przechodzą weryfikację (dowód: nagłówki `Authentication-Results` z czterech skrzynek).
- [ ] Wiadomość zawiera kod w treści i **nie** zawiera linku (dowód: wynik testu + zrzut wiadomości).
- [ ] Region przetwarzania i brak trenowania modeli są potwierdzone dokumentacją dostawcy (linki w `poczta.md`).
- [ ] Plan wysyłkowy pokrywa szczyt w dniu wyjazdu (obliczenie w `poczta.md`).

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- mail` → wklejony wynik.
- Wklejona tabela dostarczalności (4 skrzynki: folder, czas, SPF/DKIM/DMARC).
- Wklejony fragment `rodo.md` § 9 z decyzją i datą umowy (bez danych osobowych stron umowy).
- Zrzut wiadomości OTP z zamaskowanym kodem.

**ADR:** ADR-0010 pkt 10 (zakaz transferu poza EOG, dostawca z UE/SCC, odnotowanie w dokumentacji), ADR-0003 pkt 8 (kod w treści, brak linku) i „Negatywne" (dostarczalność jako główny koszt), `rodo.md` § 9 (blokada produkcji).
**Ryzyka / uwagi:** To zadanie wymaga **decyzji człowieka** — wybór dostawcy i podpisanie umowy nie jest czynnością agenta AI. Agent przygotowuje dokument decyzyjny i konfigurację, a człowiek zatwierdza. Nie wpisuj kluczy API do repozytorium ani do dokumentu (R-14). Dostarczalność potrafi się zmienić po zmianie treści wiadomości — dlatego test wykonujemy po każdej zmianie szablonu, nie tylko raz.

---

## R-11 — Przegląd reguł dostępu i testy penetracyjne wielodostępności

**Cel:** reguły dostępu wszystkich kolekcji są widoczne w jednym dokumencie generowanym z migracji (z kontrolą w CI, że dokument i kod się nie rozjechały), a wielodostępność jest sprawdzana macierzą scenariuszy penetracyjnych obejmującą nie tylko zwykłe odczyty, ale też `expand`, endpoint `/api/batch`, subskrypcje realtime i zgadywanie identyfikatorów.

**Kontekst:** to jest „jedyny powód istnienia całego modelu" (`model-danych.md` § 4: „Żadna reguła nie może pozwalać na dostęp do danych innej pielgrzymki"), a AGENTS.md § 9.2 czyni test negatywny obowiązkowym dla każdej kolekcji. E6 (T-06) wykonuje te testy; ADR-0002 „Neutralne" i recon § 3.1 ostrzegają, że reguły PocketBase to wyrażenia tekstowe, a nie SQL — „ryzyko cichego wycieku między pielgrzymkami" (recon § 6 pkt 14), a superuser ignoruje reguły (recon § 6 pkt 7). E3-02 wprost odsyła do tego zadania: „reguły dostępu w PocketBase (E1, R-11) muszą odrzucać żądania roli `user` niezależnie od tego, co robi frontend". Brakuje natomiast (a) miejsca, w którym reguły są **czytelne dla człowieka**, i (b) scenariuszy wykraczających poza proste CRUD.

**Zależy od:** B-06, T-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `scripts/dump-rules.mjs` | generuje tabelę reguł z migracji (albo z żywego schematu) do dokumentu |
| utwórz | `docs/architecture/reguly-dostepu.md` | wygenerowana tabela + macierz scenariuszy + rejestr przeglądów |
| utwórz | `tests/integration/access-rules/penetration.spec.ts` | scenariusze penetracyjne (batch, expand, realtime, ID) |
| zmień | `.github/workflows/ci.yml` | krok `node scripts/dump-rules.mjs --check` (dokument musi być zgodny z migracjami) |
| utwórz | `docs/architecture/przeglad-regul.md` | checklista przeglądu przed każdym wydaniem (do odhaczenia w PR) |

**Jak to zrobić (kroki):**
1. `dump-rules.mjs`: źródłem prawdy są **migracje** (`model-danych.md` § 1 pkt 1), więc generuj tabelę z plików `apps/api/migrations/*.js`; jeśli parsowanie kodu JS okaże się kruche, użyj alternatywy: w harnessie (T-02) pobierz schemat z żywego PocketBase (`GET /api/collections` z kontem superusera) i wygeneruj dokument z tego wyniku. Wybierz **jedną** metodę i opisz ją w dokumencie.
2. Format dokumentu: tabela kolekcja × akcja (list/view/create/update/delete) z dosłowną treścią reguły, kolumną „kto przechodzi" i kolumną „test" (nazwa pliku testu, który tego pilnuje). Dodaj nagłówek „Wygenerowano z migracji <commit> w <data>; nie edytuj ręcznie".
3. `--check` w CI: ponowne wygenerowanie i porównanie z plikiem w repozytorium; różnica = czerwony build z komunikatem `Uruchom: node scripts/dump-rules.mjs`. Dzięki temu zmiana reguły bez aktualizacji dokumentu jest niemożliwa.
4. Macierz scenariuszy penetracyjnych (minimum 12, każdy jako test w `penetration.spec.ts`):
   (1) pielgrzym A nie widzi rekordu uczestnika B w tej samej pielgrzymce;
   (2) pielgrzym A nie widzi rekordu uczestnika w **innej** pielgrzymce;
   (3) pielgrzym nie widzi treści pielgrzymki w statusie `draft`;
   (4) organizator pielgrzymki X nie widzi uczestników pielgrzymki Y;
   (5) niezalogowany nie widzi `participants` (żadnego rekordu);
   (6) użytkownik nie widzi `access_logs`;
   (7) użytkownik nie odczyta `user_points` ani `favorites` innego użytkownika;
   (8) `expand=user,pilgrimage` na liście uczestników nie ujawnia danych z pielgrzymki, do której użytkownik nie należy (rozwijanie **respektuje** regułę widoku — trzeba to udowodnić);
   (9) `POST /api/batch` z żądaniami w imieniu innego użytkownika jest odrzucony dla każdej operacji (endpoint batch potrafi ominąć założenia klienta);
   (10) subskrypcja realtime (SSE) na `participants` nie dostarcza zdarzeń z innej pielgrzymki;
   (11) zgadywanie identyfikatorów: 15-znakowe ID nie chroni danych — losowe ID z innej pielgrzymki daje `404`/`403`, nie dane;
   (12) próba zmiany pola `role` na `admin` przez zwykłego użytkownika jest odrzucona (`model-danych.md` § 4: „roli `role` nie może zmienić sam użytkownik").
5. Każdy scenariusz ma wariant pozytywny (uprawniony widzi to, co powinien) — test, który blokuje wszystko, też jest błędem.
6. Rejestr przeglądów: tabela w `reguly-dostepu.md` (data, osoba, commit, wynik, uwagi) — przegląd wykonujemy przy każdej zmianie reguł i przed każdym wydaniem produkcyjnym. Checklista w `przeglad-regul.md`: czy każda nowa kolekcja ma komplet reguł, czy nowa kolekcja ma test negatywny, czy żadna reguła nie jest pusta (`""` = dostęp publiczny), czy nie pojawiło się `.id != ""` (`model-danych.md` § 4 pkt 4: to sygnał zapomnianego filtrowania).
7. `dump-rules.mjs` dodatkowo raportuje **podejrzane** reguły: puste (`""`) dla kolekcji z danymi osobowymi, reguły bez odwołania do `@request.auth`, reguły z `!= ''`. Ostrzeżenia nie blokują builda, ale muszą być wypisane w CI i w przeglądzie.
8. Współpraca z E6: T-06 pokrywa przypadki podstawowe dla każdej kolekcji, R-11 dokłada scenariusze przekrojowe. Nie duplikuj testów — jeśli scenariusz trafia do R-11, usuń go z T-06 albo odwrotnie; w dokumencie wskaż, który plik jest właścicielem przypadku.

**Kontrakt / interfejsy:**
- `node scripts/dump-rules.mjs` → aktualizuje `reguly-dostepu.md`; `--check` → kod 1 przy różnicy.
- `interface RuleRow { collection: string; action: 'list' | 'view' | 'create' | 'update' | 'delete'; rule: string; who: string; testFile: string | null }`
- `interface PenetrationCase { id: string; description: string; actor: 'anonymous' | 'user' | 'admin'; target: string; expected: 'allow' | 'deny'; spec: string }`
- Zasada wiążąca: **każda nowa kolekcja** wymaga trzech rzeczy w tym samym PR-ze — migracji z regułami (B-06), testu negatywnego (T-06/R-11) i wiersza w `reguly-dostepu.md`. Brak któregokolwiek = PR wraca.

**Testy (obowiązkowe):**
- `tests/integration/access-rules/penetration.spec.ts`: 12 scenariuszy z kroku 4, każdy z asercją na brak danych w odpowiedzi (nie tylko na kod statusu) — reguła może zwrócić `200` z pustą listą i to jest wynik poprawny, ale musi być **udowodnione** asercją na długość listy.
- Test `batch`: żądanie wsadowe mieszające operacje dozwolone i niedozwolone — dozwolone przechodzą, niedozwolone są odrzucone (żadna nie „przecieka").
- Test realtime: subskrypcja z tokenem użytkownika A, zapis rekordu w pielgrzymce B (przez superusera) → brak zdarzenia w ciągu 3 s; zapis w pielgrzymce A → zdarzenie dociera.
- Test dokumentu: `node scripts/dump-rules.mjs --check` zwraca 0; po ręcznej zmianie reguły w dokumencie zwraca 1.
- Test negatywny (dowód działania bramki): tymczasowe wyłączenie jednej reguły w migracji → czerwony test z nazwą kolekcji i akcji.
- Komenda: `npm run test:integration -- penetration`, `node scripts/dump-rules.mjs --check`.

**Kryteria akceptacji:**
- [ ] Wszystkie 12 scenariuszy penetracyjnych przechodzi, każdy z wariantem pozytywnym.
- [ ] `reguly-dostepu.md` jest generowany i CI wykrywa rozjazd z migracjami.
- [ ] Każda kolekcja ma w dokumencie wskazany plik testu, który pilnuje jej reguł.
- [ ] Skrypt raportuje podejrzane reguły (puste, bez `@request.auth`) i wynik jest widoczny w CI.
- [ ] Rejestr przeglądów zawiera wpis dla bieżącego wydania.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- penetration` → wklejony wynik z listą 12 scenariuszy.
- `node scripts/dump-rules.mjs --check` → wynik 0 oraz wklejona tabela reguł dla `participants`.
- Wklejony wynik czerwonego przebiegu po celowym wyłączeniu reguły.
- Wklejony wpis w rejestrze przeglądów.

**ADR:** `model-danych.md` § 4 (reguły i zasady, których nie wolno złamać), ADR-0002 pkt 3 (reguły wyłącznie w migracjach, nie w panelu), ADR-0006 pkt 2 (obowiązkowy test negatywny), ADR-0011 pkt 7 (superuser ignoruje reguły — organizatorzy go nie dostają), recon § 6 pkt 14.
**Ryzyka / uwagi:** Reguły PocketBase to wyrażenia tekstowe — literówka w regule nie jest błędem składni, tylko cichym otwarciem dostępu; dlatego dokument generowany z migracji i testy negatywne są ważniejsze niż przegląd „na oko". Endpoint `/api/batch` i realtime zasługują na szczególną uwagę, bo najczęściej wypadają z przeglądu. Rozjazd nazw pól: `model-danych.md` § 3.12 definiuje `access_logs` jako (`user`, `pilgrimage`, `action`, `record_count`, `created`), a E3-12 opisuje pola `actor`, `occurred_at`, `ip_hash`, `user_agent` — wybierz **jeden** kształt na podstawie migracji i zgłoś rozbieżność do aktualizacji dokumentacji (nie zmieniaj modelu po cichu).

---

## R-12 — Skanowanie podatności zależności i obrazów

**Cel:** każda zależność npm i każdy obraz bazowy (PocketBase, nginx, alpine, Caddy) jest skanowany pod kątem znanych podatności w cotygodniowym przebiegu i przy każdym PR-ze, z progami wagi, terminami naprawy i rejestrem jawnych wyjątków — żaden wyjątek nie może być „cichym ignorowaniem".

**Kontekst:** ADR-0009 pkt 7 wymaga Dependabota (npm, Docker, Actions) i CodeQL; to zadanie dokłada **progi i proces naprawy**, bo sam alert bez decyzji „co z tym robimy" nic nie zmienia. ADR-0011 „Negatywne" ostrzega, że aktualizacje bezpieczeństwa PocketBase zależą od nas (brak automatycznych aktualizacji obrazu; Dependabot nie obejmuje binarek → D-16). AGENTS.md § 7 zakazuje zależności nieutrzymywanych (> 2 lata bez wydania) i o niejasnej licencji, więc skan musi obejmować także licencje.

**Zależy od:** D-17

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/workflows/security.yml` | cotygodniowy skan + skan przy PR (osobny plik od `ci.yml`) |
| utwórz | `docs/architecture/podatnosci.md` | progi, terminy naprawy, proces wyjątków, rejestr wyjątków |
| utwórz | `scripts/check-audit-exceptions.mjs` | walidacja rejestru wyjątków (issue + termin ważności) |
| zmień | `package.json` | skrypt `security:audit` (`npm audit --audit-level=high`) |
| zmień | `docs/architecture/operacje.md` | § 5: alert „nowa podatność krytyczna" i procedura reakcji |

**Jak to zrobić (kroki):**
1. `security.yml` (osobny plik, żeby nie kolidować z `ci.yml` z D-05/D-06): wyzwalacze `schedule: '0 4 * * 1'` (poniedziałek 4:00 UTC) i `pull_request`; kroki: `npm ci`, `npm audit --audit-level=high --json`, skan obrazów (`trivy image` dla obrazów budowanych w D-02/D-03), CodeQL (jeśli jeszcze nie skonfigurowany przez D-17) oraz `gitleaks` dla sekretów (D-17).
2. Progi i terminy naprawy — zapisz w `podatnosci.md`: krytyczna (CVSS ≥ 9,0 lub `critical`) → 7 dni; wysoka → 30 dni; średnia → 90 dni; niska → przy okazji najbliższej aktualizacji. Termin liczony od daty alertu, nie od daty zauważenia.
3. Zależności deweloperskie (devDependencies) nie blokują merge, ale podatność krytyczna w nich też ma termin — inaczej „dev-only" staje się wiecznym wyjątkiem. Wyjątek: podatność w narzędziu, którego nie uruchamiamy w CI ani w produkcji — wtedy wpis do rejestru wyjątków.
4. Rejestr wyjątków w `podatnosci.md`: tabela (pakiet/obraz, podatność/CVE, uzasadnienie, numer issue, data wygaśnięcia, osoba). `check-audit-exceptions.mjs` failuje, gdy: brak numeru issue, brak daty wygaśnięcia, data wygaśnięcia minęła, albo wpis dotyczy podatności krytycznej (tych nie wyjątkujemy — naprawiamy lub usuwamy funkcję).
5. Licencje: skan licencji zależności (`license-checker` przez `npx` w CI, bez dodawania zależności produkcyjnej) i porównanie z listą dozwolonych (MIT, Apache-2.0, BSD, ISC, OFL) — niedozwolona licencja (np. GPL w kodzie, który dystrybuujemy, albo licencja nie-OSI jak w przypadku Directusa, recon § 3.3) blokuje merge.
6. Dependabot: ustaw grupowanie aktualizacji (jedna PR na tydzień dla npm, osobno dla obrazów i Actions) i przypisz właściciela przeglądu; dokumentuj w `podatnosci.md`, że Dependabot **nie** obejmuje binarki PocketBase (D-16) — to najczęstsze złudzenie bezpieczeństwa w tym projekcie.
7. Skan obrazów: przypnij wersje obrazów i skanuj **ten konkretny** tag (`trivy image nginx:1.27-alpine`), nie `latest`; wynik zapisuj jako artefakt CI (JSON) i komentuj w PR przy niepowodzeniu.
8. Reakcja: alert krytyczny → issue z etykietą `bezpieczenstwo` i terminem; jeśli podatność dotyczy uwierzytelniania lub dostępu do danych, włącz procedurę z R-13 (ocena, czy doszło do naruszenia).
9. Nie dodawaj nowych zależności „po to, żeby skan działał" poza narzędziami CI (trivy/CodeQL działają jako akcje). Jeśli używasz `license-checker`, uruchamiaj go przez `npx` i zapisz wersję w workflow.

**Kontrakt / interfejsy:**
- `npm run security:audit` → `npm audit --audit-level=high`; kod 1 przy znalezieniu podatności wysokiej lub krytycznej.
- `interface AuditException { package: string; advisoryId: string; reason: string; issueUrl: string; expiresAt: string; owner: string }`
- `check-audit-exceptions.mjs ` → kod 1 przy naruszeniu zasad rejestru (wypisuje konkretny wiersz).
- Progi wagi i terminy są zdefiniowane **tylko** w `podatnosci.md`; workflow odwołuje się do nich komentarzem (jedno źródło prawdy).

**Testy (obowiązkowe):**
- `tests/unit/security/audit-exceptions.spec.ts` (skrypt jako funkcja, fixture'y): (a) wyjątek bez numeru issue → kod 1; (b) wyjątek z minioną datą → kod 1; (c) wyjątek dla podatności krytycznej → kod 1; (d) poprawny wyjątek → kod 0.
- `tests/unit/security/license-allowlist.spec.ts`: licencja GPL/AGPL/MSCL → fail; MIT/Apache-2.0/BSD → pass.
- Test integracyjny workflow: lokalne uruchomienie `npm run security:audit` na sztucznie „podatnej" zależności (fixture w osobnym katalogu, nie w repo) zwraca kod 1 — dowód, że skrypt wykrywa.
- Komenda: `npm run security:audit`, `node scripts/check-audit-exceptions.mjs`.

**Kryteria akceptacji:**
- [ ] Cotygodniowy skan i skan przy PR działają (dowód: link do przebiegu w PR).
- [ ] Progi i terminy naprawy są zapisane w `podatnosci.md`, a rejestr wyjątków nie zawiera wpisów bez issue i bez terminu.
- [ ] Skan obejmuje obrazy Docker i licencje, nie tylko npm.
- [ ] Podatność krytyczna nie może zostać „wyjątkowana" — skrypt to blokuje.
- [ ] Dokumentacja mówi wprost, że Dependabot nie obejmuje binarki PocketBase (D-16).

**Dowód wykonania (wymagany w PR):**
- `npm run security:audit` → wklejony wynik (kod wyjścia + liczba podatności).
- Link do przebiegu `security.yml` w Actions.
- Wklejona tabela wyjątków z `podatnosci.md` (może być pusta — wtedy wklej nagłówek i zdanie „brak wyjątków").

**ADR:** ADR-0009 pkt 7 (Dependabot i CodeQL), ADR-0011 „Negatywne" (aktualizacje bezpieczeństwa zależą od nas; D-16 dla binarki), AGENTS.md § 7 (zakazane zależności i licencje), recon § 3.3 (przykład licencji nie-OSI).
**Ryzyka / uwagi:** Skan generuje szum — bez progów i terminów zespół przestaje patrzeć na alerty w ciągu miesiąca; dlatego rejestr wyjątków z terminem ważności jest ważniejszy niż sam skan. Nie ignoruj podatności w narzędziach budujących (`vite`, `esbuild`) — one trafiają do artefaktu. Zależność od D-17 jest przybliżona: jeśli E7 zdefiniuje D-17 inaczej, R-12 przejmuje pełny zakres skanowania (Dependabot + CodeQL + skan sekretów) i wtedy zależność zmienia się na D-05/D-06.

---

## R-13 — Procedura reagowania na incydenty (art. 33–34)

**Cel:** istnieje wykonalna procedura reakcji na naruszenie ochrony danych: od wykrycia, przez zabezpieczenie dowodów i ocenę ryzyka, po zgłoszenie do organu nadzorczego w 72 godzinach i poinformowanie osób — z szablonami, rejestrem i corocznym ćwiczeniem, które dowodzi, że procedura działa.

**Kontekst:** `rodo.md` § 10 opisuje siedem kroków i rejestr incydentów („brak incydentów"), ale nie wskazuje **kto**, **jak** i **czym** to robi, ani nie ma szablonów zgłoszeń. ADR-0010 wymienia ryzyka (wyciek listy uczestników przez błąd reguł — ocena „wysokie"), a operacje.md § 10 podaje tylko ogólny kontakt. Bez nazwanych osób i gotowych szablonów procedura jest dekoracją — a to jedyny dokument, który ma znaczenie, gdy coś się stanie.

**Zależy od:** R-05, R-11

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/architecture/incydenty.md` | procedura, role, szablony zgłoszeń, rejestr, plan ćwiczeń |
| zmień | `docs/architecture/rodo.md` | § 10: link do procedury i do rejestru |
| utwórz | `docs/architecture/incydenty/_szablon-zgloszenia.md` | szablon wpisu rejestru (pola wymagane) |
| utwórz | `scripts/check-incident-register.mjs` | walidacja rejestru (pola, terminy, zamknięcie) |
| zmień | `docs/architecture/operacje.md` | § 10: tabela eskalacji z nazwanymi rolami i numerami |

**Jak to zrobić (kroki):**
1. Role z nazwiskami (albo nazwami stanowisk, jeśli dane osobowe nie mogą trafić do repo — wtedy wskaż miejsce przechowywania listy kontaktów, np. menedżer haseł zespołu): koordynator incydentu (utrzymujący system), osoba decyzyjna (administrator danych — Ordynariat), wsparcie techniczne (druga osoba, żeby nie było pojedynczego punktu awarii). Procedura **musi** działać, gdy koordynator jest na trasie bez zasięgu — dlatego wskazany jest zastępca.
2. Kroki procedury (rozwinięcie `rodo.md` § 10 w konkretne czynności z komendami): (1) powstrzymanie — unieważnienie tokenów sesji, wyłączenie dostępu, zablokowanie podejrzanego konta, rotacja podejrzanego sekretu (R-14); (2) zabezpieczenie dowodów — kopia logów Caddy i API **przed** rotacją, zrzut `access_logs`, zapis znaczników czasu UTC, zakaz „sprzątania"; (3) ocena ryzyka — wypełniony formularz: jakie kategorie danych, ile osób, czy dane były zaszyfrowane, czy istnieje ryzyko dla praw i wolności; (4) decyzja o zgłoszeniu do organu nadzorczego — **72 godziny od stwierdzenia naruszenia**, nie od jego wystąpienia; (5) zawiadomienie osób, gdy ryzyko wysokie; (6) wpis do rejestru i post-mortem w 14 dni z zadaniem naprawczym i numerem issue.
3. Szablony: zgłoszenie do organu (kto, kiedy, jakie dane, ile osób, przyczyny, skutki, środki), zawiadomienie osoby (język prosty, bez żargonu — wzorzec jak w N-07), wpis do rejestru (pola wymagane), notatka z post-mortem. Szablony jako pliki w `docs/architecture/incydenty/`, żeby w stresie nie pisać ich od zera.
4. Rejestr incydentów: przenieś tabelę z `rodo.md` § 10 do `incydenty.md` (albo zostaw w RODO i linkuj — wybierz jedno, bez duplikacji) z kolumnami: data wykrycia, data wystąpienia, opis, kategorie danych, liczba osób, ryzyko, czy zgłoszono do organu (data), czy poinformowano osoby (data), działania, zadanie naprawcze (issue), data zamknięcia. `check-incident-register.mjs` failuje, gdy: incydent bez daty wykrycia, bez oceny ryzyka, „zgłoszono: tak" bez daty, albo otwarty dłużej niż 90 dni bez zadania naprawczego.
5. Ćwiczenie (tabletop) raz w roku: scenariusz (np. „lista uczestników pielgrzymki dostępna publicznie przez błędną regułę"), uczestnicy, przebieg, wypełnione szablony, czas do decyzji o zgłoszeniu. Wynik zapisany w rejestrze ćwiczeń z datą i wnioskami — to jedyny dowód, że procedura jest wykonalna.
6. Detekcja: wskaż źródła, z których incydent może zostać wykryty: alerty z D-15 (5xx, wzrost liczby żądań, nieudane logowania), R-05 (analiza logów), R-12 (podatność wykorzystana), zgłoszenie od użytkownika (formularz/kontakt z `rodo.md` § 6), audyt reguł R-11. Dla każdego źródła zapisz, kto i w jakim czasie reaguje.
7. Godziny: procedura nie może zakładać, że incydent zdarzy się w godzinach pracy. Zapisz zasadę: pierwsze 72 godziny liczymy zawsze, a osoba, która wykryła zdarzenie, ma obowiązek poinformować koordynatora natychmiast, także w nocy i w weekend — brak reakcji nie przesuwa terminu ustawowego.
8. Ćwiczenie „na sucho" w tym zadaniu (dowód wykonania): przeprowadź symulację na środowisku lokalnym — wyłącz jedną regułę dostępu w kopii bazy, wygeneruj dostęp do cudzego rekordu, wypełnij rejestr i szablony, **nie** wysyłając nic na zewnątrz. Wynik wklej do PR razem z wypełnionymi szablonami (z danymi fikcyjnymi).

**Kontrakt / interfejsy:**
- `interface IncidentRecord { detectedAt: string; occurredAt: string | null; description: string; dataCategories: string[]; affectedPersons: number | null; riskLevel: 'low' | 'medium' | 'high'; reportedToAuthorityAt: string | null; notifiedSubjectsAt: string | null; remediationIssue: string | null; closedAt: string | null }`
- `docs/architecture/incydenty/_szablon-zgloszenia.md` — sekcje obowiązkowe oznaczone jako wymagane; skrypt sprawdza ich obecność.
- Zasada wiążąca: żadne działanie porządkowe (rotacja, czyszczenie, przywracanie backupu) nie może rozpocząć się przed zabezpieczeniem dowodów; wyjątkiem jest powstrzymanie dalszego wycieku.

**Testy (obowiązkowe):**
- `tests/unit/docs/incident-register.spec.ts` (skrypt jako funkcja, fixture'y): (a) wpis bez daty wykrycia → kod 1; (b) „zgłoszono do organu" bez daty → kod 1; (c) incydent otwarty 120 dni bez zadania naprawczego → kod 1; (d) kompletny wpis → kod 0.
- Test szablonów: każdy szablon zawiera wszystkie sekcje wymagane przez skrypt (asercja na listę nagłówków — brak sekcji = błąd).
- Test procedury (symulacja): wypełniony szablon po ćwiczeniu przechodzi walidację skryptu — dowód, że szablon da się wypełnić w rozsądnym czasie (mniej niż 30 minut).
- Test negatywny: wpis z oznaczeniem „zgłoszono do organu” bez daty jest odrzucany przez skrypt, a wpis otwarty > 90 dni bez zadania naprawczego blokuje zamknięcie — procedura nie przechodzi połowicznie.
- Test negatywny: wpis z oznaczeniem „zgłoszono do organu” bez daty jest odrzucany przez skrypt, a wpis otwarty dłużej niż 90 dni bez zadania naprawczego blokuje zamknięcie — procedura nie przechodzi połowicznie.
- Komenda: `node scripts/check-incident-register.mjs`, `npm run test:unit -- incident-register`.

**Kryteria akceptacji:**
- [ ] Procedura ma nazwane role i zastępcę (dowód: tabela w `incydenty.md`).
- [ ] Istnieją cztery szablony (organ, osoba, rejestr, post-mortem) i wszystkie przechodzą walidację.
- [ ] Rejestr ma komplet pól, a skrypt blokuje wpisy niekompletne.
- [ ] Ćwiczenie „na sucho" zostało wykonane, a jego wynik i wypełnione szablony są w PR.
- [ ] `rodo.md` § 10 linkuje do procedury i rejestru (bez duplikowania treści).

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-incident-register.mjs` → wynik.
- Wklejony wypełniony szablon zgłoszenia (dane fikcyjne) z ćwiczenia.
- Zrzut tabeli ról i czasów reakcji z `incydenty.md`.
- Wklejony dziennik ćwiczenia: godzina wykrycia → godzina decyzji (czas krótszy niż 72 h).

**ADR:** `rodo.md` § 10 (kroki procedury), ADR-0010 (ryzyka i odpowiedzialność), ADR-0009 pkt 4 (sekrety i rotacja), operacje.md § 10 (eskalacja), art. 33–34 RODO.
**Ryzyka / uwagi:** Rejestr incydentów zawiera dane osobowe (kto, co, kiedy) — obejmij go retencją i dostępem wyłącznie dla administratora danych; nie wpisuj do niego treści, które same są danymi osobowymi uczestników (identyfikatory wystarczą). Nie ćwicz procedury na produkcji. Jeśli w ćwiczeniu okaże się, że nie da się ustalić zakresu wycieku, bo logi nie zawierają potrzebnych informacji, to wniosek naprawczy należy do R-05 (zakres logowania), a nie do tego zadania.

---

## R-14 — Rotacja sekretów: inwentarz, kalendarz, weryfikacja

**Cel:** każdy sekret systemu ma właściciela, miejsce przechowywania, okres rotacji, procedurę wymiany oflagowaną jako wykonalna komendami, skutek wycieku (blast radius) i weryfikację po rotacji („stare poświadczenie nie działa"); kalendarz rotacji jest pilnowany skryptem, a inwentarz pokrywa wszystkie zmienne z `.env.example`.

**Kontekst:** operacje.md § 9 podaje cztery sekrety i terminy (hasło superusera 6 miesięcy, klucz API poczty 12, klucz SSH 12, klucz `age§ 24) i kończy zasadą „sekret, o którym nie wiesz, czy został unieważniony, jest sekretem aktywnym". Brakuje jednak inwentarza obejmującego **wszystkie** sekrety, w tym te najgroźniejsze: klucz podpisu tokenów w `pb_data` (operacje.md § 3.1: „jego utrata wylogowuje wszystkich") oraz `PB_ENCRYPTION_KEY` (utrata = utrata skonfigurowanego SMTP). Dochodzą sekrety z innych zadań: `CONSENT_IP_PEPPER` (R-02), klucz API dostawcy poczty (R-10), klucz `age` do backupów (D-12), sekret odbiorcy raportu retencyjnego (R-03) i klucz wdrożeniowy `DEPLOY_SSH_KEY` (D-08).

**Zależy od:** R-10, R-13

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/architecture/sekrety.md` | inwentarz sekretów, procedury rotacji, kalendarz, rejestr rotacji |
| utwórz | `scripts/check-secrets.mjs` | walidacja inwentarza i kalendarza + skan `.env.example` |
| zmień | `docs/architecture/operacje.md` | § 9: link do inwentarza (bez duplikowania tabeli) |
| zmień | `.env.example` | znaczniki `ZMIEŃ-MNIE` w miejsce wartości, komentarz „nigdy nie commituj wypełnionego .env" |
| zmień | `.github/workflows/ci.yml` | krok `node scripts/check-secrets.mjs` (część bramki higieny z D-17) |

**Jak to zrobić (kroki):**
1. Inwentarz: tabela (nazwa, gdzie przechowywany, właściciel, okres rotacji, skutek wycieku, procedura wymiany, weryfikacja po rotacji, data ostatniej rotacji, data następnej). Wymień co najmniej: hasło superusera PocketBase, `PB_ENCRYPTION_KEY`, klucz podpisu tokenów (`pb_data`), `SMTP_PASSWORD`/`MAIL_API_KEY`, `CONSENT_IP_PEPPER`, klucz `age` do backupów, `DEPLOY_SSH_KEY`, token do odczytu raportów DMARC, klucz dostępu do rejestru obrazów (`GHCR_TOKEN`).
2. Dla każdego sekretu opisz **skutek wycieku** (blast radius) — to najważniejsza kolumna, bo decyduje o kolejności reakcji. Przykłady do zapisania: klucz podpisu tokenów = możliwość podszycia się pod dowolnego użytkownika; `PB_ENCRYPTION_KEY` = odczyt ustawień SMTP i możliwość wysyłki w imieniu systemu; `CONSENT_IP_PEPPER` = możliwość odwrócenia skrótów IP z R-02 (czyli częściowa re-identyfikacja).
3. Procedury wymiany muszą być wykonalne komendami, nie opisami: dla każdego sekretu podaj dokładną sekwencję (np. „wygeneruj nowy klucz: `openssl rand -hex 16` dla `PB_ENCRYPTION_KEY`; wstaw do GitHub Secrets; zrestartuj kontener: `docker compose up -d --force-recreate api`; sprawdź log startu; sprawdź, że stare poświadczenie zwraca błąd"). Zapisuj też, czy rotacja wymaga **przerwy w działaniu** (klucz podpisu tokenów wylogowuje wszystkich — zaplanuj to poza pielgrzymką).
4. Weryfikacja po rotacji (obowiązkowa): krok „stare poświadczenie nie działa" dla każdego sekretu, z konkretną komendą. Bez tego rotacja jest tylko deklaracją — a stary klucz nadal może leżeć w `authorized_keys`.
5. Kalendarz: data następnej rotacji = ostatnia rotacja + okres. `check-secrets.mjs` failuje, gdy: (a) jakikolwiek sekret z inwentarza ma minioną datę następnej rotacji; (b) klucz z `.env.example` nie występuje w inwentarzu; (c) w `.env.example` którakolwiek zmienna ma wartość, która wygląda na prawdziwy sekret (długość > 20 znaków, brak znacznika `ZMIEŃ`/`example`/pusta); (d) w repozytorium istnieje plik `.env` (nie powinien, jest w `.gitignore`).
6. Rotacja awaryjna (wyciek): procedura natychmiastowa — unieważnij (revoke) u dostawcy, wygeneruj nowy, wdróż, unieważnij wszystkie sesje (zmiana klucza podpisu tokenów), sprawdź `access_logs` w poszukiwaniu nietypowych dostępów, wpisz zdarzenie do rejestru incydentów (R-13). Nie czekaj na okno serwisowe — wyciek nie czeka.
7. Rejestr rotacji w `sekrety.md`: data, sekret, osoba, wynik weryfikacji, uwagi. Wpis jest dowodem — brak wpisu po rotacji oznacza, że rotacja się nie odbyła.
8. Sekrety w CI: używaj GitHub Secrets i zmiennych środowiskowych; zakaz wypisywania sekretów w logach workflow (`echo` z sekretem = wyciek w logu, który zostaje w historii). Dodaj do `check-secrets.mjs` skan plików `.github/workflows/**` pod kątem `echo` z wyrażeniem `secrets.`.
9. Nie przechowuj listy kontaktów ani danych osobowych w inwentarzu — kolumna „właściciel" wskazuje rolę, a nie nazwisko (albo miejsce w menedżerze haseł).

**Kontrakt / interfejsy:**
- `interface SecretEntry { name: string; storage: string; ownerRole: string; rotationMonths: number; blastRadius: string; procedure: string; verification: string; lastRotatedAt: string; nextRotationAt: string }`
- `node scripts/check-secrets.mjs` → kod 1 z wypisem: `<nazwa>: następna rotacja minęła <data>` / `<klucz>: brak w inwentarzu` / `.env.example:<linia>: wartość wygląda na sekret`.
- Zasada wiążąca: każdy nowy sekret wprowadzony przez inne zadanie (R-02, R-03, R-10, D-08, D-12) **musi** dostać wiersz w inwentarzu w tym samym PR-ze.

**Testy (obowiązkowe):**
- `tests/unit/security/check-secrets.spec.ts` (skrypt jako funkcja, fixture'y): (a) inwentarz z minioną rotacją → kod 1; (b) klucz z `.env.example` nieobecny w inwentarzu → kod 1; (c) `.env.example` z wartością `SMTP_PASSWORD=abcdefghijklmnopqrstuvwxyz` → kod 1; (d) poprawny inwentarz → kod 0; (e) workflow z `echo `{{ secrets.X }}` → kod 1.
- Test kompletności: każda zmienna z `.env.example` kończąca się na `_KEY`, `_PASSWORD`, `_TOKEN`, `_SECRET`, `_PEPPER` ma wiersz w inwentarzu (asercja po nazwach).
- Test manualny (dowód): wykonaj rotację jednego sekretu na środowisku lokalnym (np. `PB_ENCRYPTION_KEY` na kopii) i wklej wynik weryfikacji „stare nie działa, nowe działa" + wpis w rejestrze rotacji.
- Test negatywny: wartość w `.env.example` dłuższa niż 20 znaków i nieoznaczona jako przykład zostaje odrzucona przez skrypt (kod 1), a sekret z inwentarza po terminie rotacji blokuje build.
- Test negatywny: wartość w `.env.example` dłuższa niż 20 znaków i nieoznaczona jako przykład zostaje odrzucona przez skrypt (kod 1), a sekret po terminie rotacji blokuje build.
- Komenda: `node scripts/check-secrets.mjs`, `npm run test:unit -- check-secrets`.

**Kryteria akceptacji:**
- [ ] Inwentarz pokrywa wszystkie sekrety z `.env.example` i z zadań R-02, R-03, R-10, D-08, D-12.
- [ ] Każdy wpis ma skutek wycieku (blast radius), procedurę i weryfikację po rotacji.
- [ ] Kalendarz rotacji jest pilnowany skryptem; minięty termin = czerwony build.
- [ ] Rotacja awaryjna ma osobną, natychmiastową procedurę z linkiem do rejestru incydentów.
- [ ] Repozytorium nie zawiera żadnego pliku `.env` ani wartości wyglądającej na sekret (dowód: wynik skryptu).

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-secrets.mjs` → wynik 0 + wklejona tabela inwentarza (bez wartości sekretów).
- Wklejony wpis z rejestru rotacji po wykonanej próbie rotacji na środowisku lokalnym.
- Wklejony wynik czerwonego przebiegu po celowym ustawieniu w `.env.example` wartości wyglądającej na sekret.

**ADR:** ADR-0010 pkt 9 (sekrety poza repozytorium i poza logami), AGENTS.md § 3 i § 5 (zakaz sekretów w repo; operacje na GitHubie tylko za zgodą człowieka), ADR-0011 pkt 7 (hasło superusera, tunel SSH), operacje.md § 9 (istniejące terminy rotacji).
**Ryzyka / uwagi:** Rotacja klucza podpisu tokenów i `PB_ENCRYPTION_KEY` to operacje nieodwracalne i wpływające na wszystkich użytkowników — planuj je poza pielgrzymkami i **zawsze** po backupie (D-11). Nie wpisuj wartości sekretów do dokumentu, nawet „tymczasowo" — dokument w repo jest trwały. Zmiana sekretu w GitHub Secrets wymaga uprawnień i jest operacją na zdalnym repozytorium: agent przygotowuje polecenia, a wykonuje je człowiek (AGENTS.md § 3).
