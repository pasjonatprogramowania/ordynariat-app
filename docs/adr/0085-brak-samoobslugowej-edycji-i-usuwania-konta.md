# ADR-0085: Brak samoobsługowej edycji danych i usuwania konta oraz lekka retencja eventowa

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) § 5 i § 10, `apps/api/hooks/gdpr.pb.js`, `apps/api/hooks/profile.pb.js`, `apps/api/hooks/adminDelete.pb.js`, `apps/web/src/views/AccountView.vue`, `docs/architecture/rodo.md`

## Kontekst

W [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) § 5 pierwotnie założono brak samoobsługowego usuwania i eksportu w UI, jednak później dopisano samoobsługowe endpointy (`gdpr/export`, `gdpr/deletion-request`, `gdpr/deletion-confirm`, `gdpr/request`), samoobsługową edycję profilu (`POST /api/ordynariat/profile`) oraz zezwolenie na zapis własnego rekordu `users`/`participants` w regułach PocketBase, mimo że ekran `AccountView.vue` pozostał wyłącznie read-only. Ponadto `docs/architecture/rodo.md` rozrósł się o korporacyjną retencję (12–24 miesiące, karencja 30 dni, kwartalne testy odtwarzania) i wpisy niebędące danymi osobowymi, niepasujące do lekkiej aplikacji pielgrzymkowej czyszczonej po zakończeniu wydarzenia.

Właściciel podjął decyzję (#495): wyłączyć na stałe samoobsługową edycję danych użytkownika oraz samoobsługowe usuwanie/eksport konta (edycję i usunięcie może wykonać wyłącznie administrator / organizator), a politykę `rodo.md` uprościć do modelu lekkiej aplikacji eventowej z krótkim czyszczeniem po pielgrzymce.

## Decyzja

Przyjmujemy poniższe zasady, korygujące § 5 i § 7–9 w [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md):

1. **Wyłącznie administracyjna edycja danych i usuwanie kont:**
   - Usuwamy samoobsługowe endpointy `/api/ordynariat/gdpr/export`, `/api/ordynariat/gdpr/deletion-request`, `/api/ordynariat/gdpr/deletion-confirm`, `/api/ordynariat/gdpr/request` oraz testowy `/api/ordynariat/test/last-deletion-code`.
   - Ograniczamy `POST /api/ordynariat/profile` wyłącznie do roli `admin` / superadmin (`403` dla `user` i `opiekun`), a reguły `users.updateRule` i `participants.updateRule` zawężamy migracją do administratora i superadmina.
   - Ekran `apps/web/src/views/AccountView.vue` pozostaje wyłącznie do odczytu; użytkownik zgłasza poprawki danych lub żądanie usunięcia konta organizatorowi / administratorowi (twarde usunięcie realizowane przez `admin` / `POST /api/ordynariat/delete-participant`).
   - Mechanizm zabezpieczający OTP (`onRecordAuthRequest` w `gdpr.pb.js`) pozostaje aktywny.
2. **Lekki rejestr RODO (`docs/architecture/rodo.md`) dla aplikacji eventowej:**
   - Krótka retencja po pielgrzymce (`end_date + 14 dni` docelowo dla danych uczestników, czatu, załączników, logów i kopii zapasowych; w samym PR-ze dokumentacyjnym bez naruszania kompatybilności istniejących testów `retention.pb.js` / `retention.sh`).
   - Rejestr czynności przetwarzania obejmuje wyłącznie realne dane osobowe administratora (zapisy + zdrowie, opcjonalny PESEL, OTP/e-mail, czat/push, opcjonalne proxy Cloudflare Workers AI), bez technicznych flag, anonimowych opinii, linków zewnętrznych „Nawiguj”, lokalnej pamięci RAM przeglądarki czy zapytań użytkownika na jego własnym kluczu OpenRouter.
   - Jawnie opisujemy transfer poza EOG (Cloudflare Workers AI oraz metadane Web Push) zamiast kategorycznego „Zakazany”, oraz prosty przegląd rejestru i pojedynczy test odtworzenia kopii przed startem sezonu pielgrzymkowego.

## Konsekwencje

### Pozytywne

- Spójność między API, regułami PocketBase, read-only ekranem `AccountView.vue` i dokumentacją `rodo.md`.
- Mniejsza powierzchnia ataku po usunięciu 5 samoobsługowych endpointów mutujących/eksportujących dane osobowe.
- Dokument `rodo.md` staje się realny i czytelny dla organizatorów małej aplikacji eventowej.

### Negatywne / koszty

- Organizatorzy muszą obsłużyć ewentualne prośby o poprawkę danych lub wcześniejsze usunięcie konta ręcznie w panelu przed automatyczną czystką po pielgrzymce.
- Dostosowanie domyślnych terminów w `retention.pb.js` / `retention.sh` (jeśli będzie potrzebne poniżej 1 miesiąca) wymaga osobnej zmiany w kodzie i migracjach `retention_months`.

### Neutralne

- Administrator nadal ma w panelu funkcję usuwania konta i danych uczestnika (`delete-participant`).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Dopisanie przycisków edycji danych, eksportu JSON i samoobsługowego usunięcia konta w `AccountView.vue` | Wprost odrzucone przez właściciela projektu (#495): edycja i usunięcie ma przysługiwać wyłącznie administratorowi |
| Pozostawienie samoobsługowych endpointów `gdpr/*` jako ukrytego martwego API | Zostawiałoby zbędne wektory wycieku/usunięcia danych przy wyłączonej samoobsłudze |

## Powiązane

- Issues: #495, #498, #474
- Dokumentacja: `docs/architecture/rodo.md`, [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md)
