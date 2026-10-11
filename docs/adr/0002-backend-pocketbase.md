# ADR-0002: PocketBase jako backend i baza danych

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/api`, `infra/docker`, model danych, `packages/api-client`


> **Korekta:** ustalenia dotyczące wersji PocketBase, procedury backupu i limitów OTP
> zostały zweryfikowane na kodzie wersji 0.40.5 i doprecyzowane w [ADR-0011](0011-pocketbase-0-40-ustalenia.md).
> Ten dokument pozostaje w mocy w zakresie, w jakim ADR-0011 go nie koryguje.

## Kontekst

Potrzebujemy backendu, który w jednym `docker compose up` da:

1. **Bazę danych** dla wielu pielgrzymek (pielgrzymki → grupy → uczestnicy), planu, pieśni, modlitw, punktów mapy.
2. **Uwierzytelnianie OTP na e-mail** (patrz [ADR-0003](0003-auth-email-otp.md)) — bez haseł.
3. **Kontrolę dostępu per rekord** — pielgrzym widzi tylko dane swojej pielgrzymki; admin widzi wszystko.
4. **Panel administracyjny** do edycji danych i przeglądania uczestników w stylu Airtable/NocoDB.
5. **API REST + SDK dla SPA** bez pisania własnego CRUD-a od zera.
6. **Migracje wersjonowane w git** — schema musi być odtwarzalna z repozytorium, nie klikana w panelu.
7. **Backup/restore** pojedynczym poleceniem, bez znajomości PostgreSQL-a.
8. Mały ślad zasobów (serwer 2 vCPU / 2 GB RAM) i niski koszt utrzymania — projekt jest
   prowadzony przez jedną osobę, nie przez zespół DevOps.

Skala jest znana i mała: dziesiątki pielgrzymek, tysiące uczestników, setki tysięcy rekordów
docelowo. To **nie** jest system o wysokiej współbieżności zapisu.

## Decyzja

**Przyjmujemy PocketBase** (pojedynczy plik binarny Go, licencja MIT) jako backend,
bazę danych i źródło panelu administracyjnego, uruchamiany w kontenerze Docker
z trwałym wolumenem.

**Wersja produkcyjna: `0.40.5`** — przypięta w `PB_VERSION`. Pierwotny zapis tego ADR-a
(„`0.30.x` lub nowsza stabilna") został skorygowany przez [ADR-0011](0011-pocketbase-0-40-ustalenia.md) § 1
po weryfikacji kodu źródłowego; **ADR-0011 jest wiążący w zakresie wersji**.

Konkretnie:

1. **Obraz:** oficjalny obraz `ghcr.io/muchobien/pocketbase:<wersja>` lub własny
   `Dockerfile` z binarką pobraną po wersji (`PB_VERSION` w `.env`) — decyzja o konkretnym
   obrazie zapada w zadaniu `K1`, wymóg: **przypięta wersja, nigdy `latest`**.
2. **Dane:** katalog `/pb/pb_data` jako nazwany wolumen Dockera. Zawiera `data.db` (SQLite),
   logi, backupy i **klucz podpisu tokenów** — dlatego nigdy nie trafia do gita
   (patrz `.gitignore`) i musi być objęty backupem.
3. **Migracje:** wszystkie kolekcje, indeksy i reguły dostępu definiowane jako pliki
   `apps/api/migrations/*.js` i uruchamiane przez `pocketbase migrate up`. Zmiana schema
   **wyłącznie** przez nowy plik migracji — ręczna zmiana w panelu jest błędem w procesie
   (wyjątek: eksperyment lokalny, którego wynik trzeba przepisać do migracji).
4. **Hooki:** logika spoza CRUD (wysyłka e-maila z kodem, walidacje międzyrekordowe,
   zliczanie miejsc) w `apps/api/hooks/*.pb.js` (JavaScript hooks) — bez kompilowania
   własnego binarium Go, dopóki to wystarcza.
5. **Seed:** dane startowe (pielgrzymka demonstracyjna, pieśni, modlitwy, plan) w
   `apps/api/seed/seed.mjs`, idempotentne (wielokrotne uruchomienie nie duplikuje rekordów).
6. **Panel PocketBase** (`/_/`) służy do diagnostyki i awaryjnej edycji przez administratora
   systemu. **Nie jest** panelem dla organizatora pielgrzymki — od tego jest `apps/admin`.
7. **Backup:** `pocketbase backup` w zadaniu cyklicznym + kopia wolumenu; procedura
   odtworzenia opisana i **przetestowana** (patrz zadanie `D-17`).

## Konsekwencje

### Pozytywne

- Zero kodu backendowego na start: CRUD, filtry, paginacja, sortowanie, upload plików,
  reguły dostępu i realtime dostajemy gotowe.
- **OTP na e-mail jest wbudowane** (kolekcja typu auth + `request-otp` / `auth-with-otp`) —
  nie piszemy własnej logiki kodów, tokenów i sesji.
- Panel administracyjny do diagnostyki od pierwszego uruchomienia.
- Obraz waży ~30 MB, startuje w milisekundach, działa na 512 MB RAM.
- Migracje to pliki JS w repo → schema jest wersjonowana i code-review-owalna.
- Jeden plik bazy = backup to skopiowanie katalogu; nie ma serwera DB do utrzymania.
- Licencja MIT — brak ograniczeń komercyjnych i brak lock-inu prawniczego.

### Negatywne / koszty

- **SQLite = jeden zapisujący na raz.** Przy tym wolumenie to zaleta, ale trzeba wiedzieć:
  długie transakcje blokują zapisy. Mitygacja: brak raportów ciężkich; operacje masowe
  (import uczestników) partiami.
- **Rozszerzanie wymaga Go**, jeśli JS hooks nie wystarczą. Mitygacja: najpierw próbujemy
  hooków JS; jeśli zabraknie — własny obraz Go z `extend`, co jest udokumentowane.
- **Ekstensja OTP nie jest częścią API „stabilnego"** — sprawdzić dokładny kontrakt
  endpointów w wersji, którą przypniemy, i pokryć testem integracyjnym (`A-02`).
- Mniejszy ekosystem niż PostgreSQL: zapytania analityczne (SQL) są możliwe, ale surowe.
- Panel PocketBase ma ograniczone uprawnienia granularne — organizator nie może dostać
  „tylko swojej pielgrzymki" w `/_/`. Dlatego budujemy `apps/admin`.

### Neutralne

- Realtime w PocketBase działa przez SSE — nie wymaga dodatkowej infrastruktury
  (bez Redisa, bez brokera).
- SQLite w wersji z PocketBase ma WAL — odczyt nie blokuje zapisu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **Supabase self-hosted** | Self-hosting to ~10 kontenerów (Postgres, GoTrue, PostgREST, Realtime, Storage, Kong, Studio, Kong, analytics). Na 2 GB RAM to ryzyko OOM; utrzymanie wymaga wiedzy o całym stacku. GoTrue nie ma tak dobrego OTP „wbudowanego w kolekcję" — wymaga konfiguracji szablonów i zewnętrznego SMTP. Koszt operacyjny nieproporcjonalny do skali. |
| **Supabase Cloud (hosted)** | Pozwala uniknąć Dockera dla backendu, ale: wymóg użytkownika brzmi „cała aplikacja ma się włączać docelowo na dockerze", dane osobowe uczestników (RODO) trafiają do USA, a darmowy plan usypia projekt. |
| **Własny backend Node/NestJS + PostgreSQL** | Pełna kontrola, ale trzeba napisać i utrzymać: auth, OTP, wysyłkę maili, CRUD, walidację, migracje, panel admina, upload plików, uprawnienia. To tygodnie pracy zamiast dni — a zespół jest jednoosobowy. |
| **Directus** | Świetny panel administracyjny i REST/GraphQL, ale auth oparty o hasła/u dostawców OAuth; OTP wymaga custom flow. Cięższy (Node + Postgres/MySQL) i bardziej „CMS" niż „backend aplikacji". |
| **NocoDB** | Daje dokładnie interfejs w stylu Airtable, ale jest narzędziem do arkuszy, nie backendem aplikacji: słabe modelowanie relacji, brak porządnego SDK do logiki biznesowej, auth nie spełnia wymogu OTP. Może być **uzupełnieniem** dla organizatora, nie fundamentem. |
| **Appwrite** | Bogaty (auth, storage, functions), self-hosted na Dockerze, ale cięższy od PocketBase i jego model uprawnień (roles/teams) jest bardziej złożony niż potrzebujemy. OTP wymaga własnej funkcji. |
| **Firebase / Firestore** | Vendor lock-in, brak self-hostingu, model dokumentowy utrudnia relacje pielgrzymka↔uczestnik, koszty nieprzewidywalne. |

## Powiązane

- [ADR-0003](0003-auth-email-otp.md) — logowanie OTP (wykorzystuje mechanizm PocketBase)
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — dane osobowe i backupy
- Issues: `B-01`..`B-14` (fundament backendu), `D-01`..`D-18` (infrastruktura)
- Źródła: [PocketBase — OTP authentication](https://pocketbase.io/docs/authentication/#otp), [PocketBase — Going to production](https://pocketbase.io/docs/going-to-production/)
