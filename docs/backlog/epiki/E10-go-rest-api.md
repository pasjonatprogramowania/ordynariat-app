# E10 — Lekkie REST API w Go przed PocketBase

- **Cel epiku:** dostawić warstwę REST API napisaną w Go, która pośredniczy między aplikacjami (`apps/web`, `apps/admin`) a PocketBase — tak, żeby cały backend (API + baza) zużywał jak najmniej pamięci i zasobów (mały VPS, jeden kontener).
- **Wartość dla użytkownika:** ta sama aplikacja, ale tańsza w utrzymaniu i szybsza w terenie (krótsze odpowiedzi, mniej transferu); organizator nie odczuwa zmiany poza szybkością.
- **Zależne epiki:** wymaga E1 (kontrakt kolekcji i reguł dostępu — API w Go nie omija reguł PocketBase, tylko je egzekwuje). Wymagają go: E2 (klient API wskazuje nowe endpointy), E7 (compose, CI dla serwisu Go).
- **Definicja ukończenia epiku (DoD):**
  - [ ] ADR-0016 rozstrzyga kształt implementacji (Opcja A albo B, patrz niżej) — PRZED jakimkolwiek kodem Go.
  - [ ] Wszystkie endpointy z tabeli G-03 odpowiadają zgodnie z kontraktem (kody, limity, format błędów).
  - [ ] Budżet zasobów spełniony i zmierzony: RSS serwisu w spoczynku poniżej progu z ADR-0016, obraz Dockera poniżej progu, start poniżej 2 s (dowód: `docker stats` + log startu).
  - [ ] Testy Go przechodzą (`go test ./...`), w tym test negatywny (użytkownik A nie widzi danych B) i test limitu pamięci w CI.
  - [ ] Bramka jakości z `AGENTS.md` § 9 przechodzi (wklejony wynik).

## Decyzja architektoniczna (wymagany ADR-0016)

Są dwie uczciwe opcje — wybór należy do ADR-0016, nie do tego epiku:

- **Opcja A — osobny serwis Go (BFF/fasada).** Osobny proces Go woła PocketBase po HTTP i wystawia uproszczone endpointy domenowe. Plus: izolacja, niezależne skalowanie, czytelny kontrakt. Minus: drugi runtime = więcej pamięci, dwa miejsca egzekwowania reguł (ryzyko rozjazdu z B-06).
- **Opcja B — endpointy Go w procesie PocketBase.** Customowe endpointy i hooki w Go (`apps/api/*.go`, `pb_hooks` w Go zamiast JS) działają w tym samym procesie co baza. Plus: najmniej pamięci (zero dodatkowego runtime'u), reguły w jednym miejscu. Minus: restart serwisu przy każdej zmianie logiki, logika spleciona z cyklem życia PocketBase.

Rekomendacja autora zadania: zacząć od Opcji B (najniższe zużycie zasobów — to był powód zadania), przejść na A tylko jeśli ADR wykaże, że logika przerosła hooki. Niezależnie od opcji: zero sekretów w repo, zero kodów OTP i pełnych e-maili w logach (maskowanie `j***@example.com`), dane testowe wyłącznie `example.com`.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| G-01 | ADR-0016: kształt API w Go (A albo B), budżet pamięci, kontrakt błędów | E1 | S | `docs/adr/0016-go-rest-api.md` |
| G-02 | Szkielet Go + Dockerfile (multi-stage, distroless) + usługa w compose | G-01 | M | `apps/api-go/*`, `infra/docker/docker-compose.yml` |
| G-03 | Endpointy domenowe (pielgrzymki, plan, śpiewnik, zapis, konto) | G-02 | L | `apps/api-go/handlers/*` |
| G-04 | Limity (3 s na żądanie w górę rzeki), cache treści publicznych, metryki `/healthz` | G-03 | M | `apps/api-go/middleware/*` |
| G-05 | Testy Go (jednostkowe + kontraktowe przeciw PocketBase w kontenerze) i bramka CI | G-03 | M | `apps/api-go/**/*_test.go`, `.github/workflows/*` |

## G-01 — ADR-0016: kształt API w Go (A albo B), budżet pamięci, kontrakt błędów

**Cel:** rozstrzygnąć PRZED kodem, czy API w Go to osobny serwis (Opcja A), czy endpointy w procesie PocketBase (Opcja B), oraz zapisać mierzalne budżety zasobów i kontrakt błędów.

**Zależy od:** —

**Pliki do zmiany:** `docs/adr/0016-go-rest-api.md` (kopia `docs/adr/0000-szablon.md`), wiersz w `docs/adr/README.md`.

**Jak to zrobić (kroki):**

1. Skopiuj `docs/adr/0000-szablon.md` do `docs/adr/0016-go-rest-api.md`.
2. Rozstrzygnij: Opcja A albo B (uzasadnienie + odrzucona opcja, zgodnie z zasadami ADR).
3. Zapisz liczby: maksymalny RSS w spoczynku, maksymalny rozmiar obrazu, limit czasu odpowiedzi p95, format błędu API (kontrakt dla `packages/api-client`).
4. Dopisz wiersz do `docs/adr/README.md`. Commit `docs(adr): 0016 go rest api`.

**Kontrakt / interfejsy:**

- ADR istnieje przed jakimkolwiek kodem Go; liczby są mierzalne (nie „mało pamięci").
- Format błędu API: `{ "code": "...", "message": "..." }` — kontrakt dla `packages/api-client`.

**Testy (obowiązkowe):**

- Test negatywny procesu: review ADR-a odrzuca wariant bez mierzalnych progów (brak liczb = ADR do poprawy, nie do zatwierdzenia).
- Sprawdzenie kompletności: ADR zawiera rozstrzygnięcie A/B, budżet RSS, budżet obrazu, limit p95 i kontrakt błędów; brak którejkolwiek sekcji to błąd i odrzucenie review.

**Kryteria akceptacji:**

- [ ] ADR istnieje przed kodem i zawiera liczby mierzalne (nie „mało pamięci").
- [ ] Rozstrzygnięta Opcja A albo B z uzasadnieniem i odrzuconą alternatywą.

**Dowód wykonania (wymagany w PR):**

- Wklejony commit `docs(adr): 0016 go rest api` oraz fragment ADR-a z tabelą budżetów.

**ADR:** ADR-0002 (backend PocketBase), ADR-0011 (pin wersji, obraz, limity).

## G-02 — Szkielet Go (M)

**Cel:** szkielet serwisu Go z Dockerfile multi-stage (runtime `distroless` albo `alpine`, użytkownik `nonroot`) i wpisem w compose, z endpointem `GET /healthz` zwracającym `200 {"status":"ok"}` w mniej niż 50 ms.

**Zależy od:** G-01

**Pliki do zmiany:** `apps/api-go/*` (moduł Go; przy Opcji B kod w `apps/api/` obok migracji), `infra/docker/docker-compose.yml`.

**Jak to zrobić (kroki):**

1. Moduł Go (osobny katalog tylko przy Opcji A; przy Opcji B kod w `apps/api/` obok migracji, kompilowany do obrazu z B-01).
2. `Dockerfile` multi-stage: budowanie na `golang:alpine`, runtime `distroless` lub `alpine` — bez powłoki, użytkownik `nonroot`, tylko potrzebne certyfikaty CA.
3. Wpis usługi w `infra/docker/docker-compose.yml` (limity `mem_limit` zgodne z ADR-0016, `restart: unless-stopped`, healthcheck na `/healthz`).
4. `GET /healthz` zwraca `200 {"status":"ok"}` w mniej niż 50 ms; log startu z wersją i limitem pamięci.

**Kontrakt / interfejsy:**

- `GET /healthz` → `200 {"status":"ok"}`; gotowość = osiągalny PocketBase.
- Limity `mem_limit` zgodne z ADR-0016; restart kontenera poniżej 2 s.

**Testy (obowiązkowe):**

- Test pozytywny: `docker compose up` stawia całość; `docker stats` pokazuje RSS poniżej progu z ADR.
- Test negatywny: ubity PocketBase → `/readyz` zwraca 503 (serwis zgłasza niegotowość zamiast wieszać żądania).

**Kryteria akceptacji:**

- [ ] `docker compose up` stawia całość; `docker stats` pokazuje RSS poniżej progu z ADR.
- [ ] Restart kontenera poniżej 2 s (wklejony log startu).

**Dowód wykonania (wymagany w PR):**

- Wklejone `docker stats` (RSS), log startu z czasem oraz odpowiedź `GET /healthz`.

**ADR:** ADR-0016 (kształt A/B, budżet pamięci).

## G-03 — Endpointy domenowe (L)

**Cel:** endpointy dokładnie dla potrzeb aplikacji (nie kopia 1:1 API PocketBase): lista pielgrzymek opublikowanych, plan + wydarzenia, pieśni/modlitwy, zapis na pielgrzymkę, konto (OTP dalej w PocketBase lub zgodnie z ADR).

**Zależy od:** G-02

**Pliki do zmiany:** `apps/api-go/handlers/*`.

**Jak to zrobić (kroki):**

1. Endpointy dokładnie dla potrzeb aplikacji: lista pielgrzymek opublikowanych, plan + wydarzenia, pieśni/modlitwy, zapis na pielgrzymkę, konto.
2. Każdy endpoint egzekwuje reguły z B-06 (kontekst pielgrzymki + rola); brak obejść „na czas testów".
3. Błędy po polsku dla użytkownika, kody: `400` walidacja, `401` brak sesji, `403` cudze dane, `404` brak zasobu, `429` limit; ciało `{ "code": "...", "message": "..." }`.
4. Walidacja wejścia po stronie Go (długości, typy, reguły równoważne `signupSchema`) — zanim zapytanie dotknie bazy.

**Kontrakt / interfejsy:**

- Kody: `400` walidacja, `401` brak sesji, `403` cudze dane, `404` brak zasobu, `429` limit; ciało `{ "code": "...", "message": "..." }`.
- `packages/api-client` przełączony na nowe endpointy bez zmian w komponentach.

**Testy (obowiązkowe):**

- Test kontraktowy każdego endpointu (pozytywny + negatywny „cudze dane → 403").
- Test negatywny bezpieczeństwa: użytkownik A nie odczyta ani nie zapisze danych użytkownika B ani danych innej pielgrzymki (odpowiedź 403, bez wycieku treści).

**Kryteria akceptacji:**

- [ ] Każdy endpoint ma test pozytywny i negatywny („cudze dane → 403").
- [ ] `packages/api-client` przełączony na nowe endpointy bez zmian w komponentach.

**Dowód wykonania (wymagany w PR):**

- Wklejony wynik `go test ./...` z nazwami przypadków kontraktowych oraz przykładowa odpowiedź `403` dla cudzych danych.

**ADR:** ADR-0016 (kontrakt błędów), ADR-0003 (OTP), B-06 (reguły dostępu).

## G-04 — Limity, cache, metryki (M)

**Cel:** timeout 3 s na każde żądanie do PocketBase, cache w pamięci tylko dla treści publicznych oraz `/healthz` + `/readyz` z licznikami i czasami p95 w logach (bez danych osobowych).

**Zależy od:** G-03

**Pliki do zmiany:** `apps/api-go/middleware/*`.

**Jak to zrobić (kroki):**

1. Timeout 3 s na każde żądanie do PocketBase (jak w aplikacjach); przekroczenie → `503` z kodem `upstream_timeout`.
2. Cache w pamięci tylko dla treści publicznych (plan, pieśni); dane osobowe i OTP nigdy (ADR-0005, ADR-0010).
3. `/healthz` + `/readyz` (gotowość = osiągalny PocketBase); liczniki żądań i czasów p95 w logach (bez danych osobowych).

**Kontrakt / interfejsy:**

- Przekroczenie timeoutu → `503 { "code": "upstream_timeout", ... }`.
- Cache wyłącznie dla treści publicznych; dane osobowe i OTP nigdy nie trafiają do cache.

**Testy (obowiązkowe):**

- Test pozytywny: treści publiczne serwowane z cache po ubiciu PocketBase; `/readyz` zwraca wtedy 503.
- Test negatywny: logi nie zawierają e-maili ani kodów OTP po żądaniach (przeszukanie logów wyrażeniem na adres i 6 cyfr).

**Kryteria akceptacji:**

- [ ] Ubity PocketBase → `/readyz` 503, a treści publiczne dalej z cache.
- [ ] Logi nie zawierają e-maili ani kodów.

**Dowód wykonania (wymagany w PR):**

- Wklejona odpowiedź `/readyz` przy ubitym PocketBase oraz fragment logów z licznikami (bez danych osobowych).

**ADR:** ADR-0016, ADR-0005 (cache offline), ADR-0010 (zakaz danych osobowych w logach).

## G-05 — Testy i CI (M)

**Cel:** testy jednostkowe handlerów i walidacji (fail → pass), testy kontraktowe przeciw PocketBase 0.40.5 w kontenerze oraz bramka CI (`go vet`, `go test ./...`, budżet obrazu i RSS).

**Zależy od:** G-03

**Pliki do zmiany:** `apps/api-go/**/*_test.go`, `.github/workflows/*`.

**Jak to zrobić (kroki):**

1. TDD: testy jednostkowe handlerów i walidacji (fail → pass), testy kontraktowe przeciw PocketBase 0.40.5 w kontenerze (jak `scripts/check-migrations.mjs`: czysty katalog danych, fikcyjne dane).
2. Test negatywny bezpieczeństwa: użytkownik A nie odczyta ani nie zapisze danych B ani danych innej pielgrzymki.
3. Bramka CI: `go vet`, `go test ./...`, budżet obrazu i RSS (fail przy przekroczeniu).

**Kontrakt / interfejsy:**

- CI failuje przy przekroczeniu budżetu obrazu/RSS z ADR-0016 oraz przy czerwonym `go vet` / `go test`.

**Testy (obowiązkowe):**

- Test jednostkowy walidacji: niepoprawne wejście odrzucone z kodem `400` i polskim komunikatem.
- Test negatywny bezpieczeństwa: użytkownik A nie odczyta ani nie zapisze danych użytkownika B ani danych innej pielgrzymki (kontraktowy, przeciw żywemu PocketBase w kontenerze).

**Kryteria akceptacji:**

- [ ] Zielona CI na PR; `go vet` i `go test ./...` przechodzą.
- [ ] Budżet obrazu i RSS egzekwowany w CI (fail przy przekroczeniu).

**Dowód wykonania (wymagany w PR):**

- Wklejony wynik `go vet` + `go test ./...` oraz fragment workflow CI z bramką budżetu.

**ADR:** ADR-0016, ADR-0006 (strategia testów), ADR-0009 (CI/CD).

## Ryzyka

- Rozjazd reguł dostępu między Go a B-06 (Opcja A) — mityguje test negatywny w G-05 na każdym PR.
- Przedwczesna optymalizacja pamięci kosztem czytelności — próg z ADR-0016 jest sufitem, nie celem; prosty kod przede wszystkim (YAGNI).
- Duplikacja logiki walidacji (Go + zod w `packages/shared`) — kontrakt testowany po obu stronach tymi samymi przypadkami z epików E1/E2.
