# ADR-0010: Przechowywanie danych, backupy i RODO

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/api`, `infra/docker`, `infra/scripts`, `apps/admin`, `apps/web`

## Kontekst

System gromadzi dane osobowe uczestników pielgrzymek: imię, nazwisko, adres e-mail,
telefon, datę urodzenia, w niektórych przypadkach numer PESEL, dane o zdrowiu
(ograniczenia, leki) i kontakt do osoby bliskiej. Są to dane **osobowe zwykłe**
(w rozumieniu RODO), a część z nich (zdrowie) należy do **danych szczególnej kategorii**
(art. 9 RODO). Administratorem danych jest Ordynariat Polowy WP.

Jednocześnie:

- projekt jest prowadzony przez jedną osobę techniczną, bez działu prawnego i bez DPO,
- dane muszą być dostępne **dla organizatora na trasie**, w warunkach polowych,
- obowiązuje zasada minimalizacji: nie zbieramy niczego, czego nie potrzebujemy,
- użytkownik (pielgrzym) ma prawo zobaczyć swoje dane, poprawić je i usunąć konto.

Bez zapisanej decyzji ryzyko jest realne: dane wrażliwe trafiają do publicznego repo,
backupy leżą nieszyfrowane, a nikt nie wie, co zrobić z żądaniem usunięcia danych.

## Decyzja

**Wszystkie dane osobowe są przechowywane wyłącznie w bazie PocketBase działającej
na serwerze w Unii Europejskiej, w wolumenie Dockera objętym szyfrowanym backupem.
Repozytorium git nie zawiera żadnych danych osobowych — ani rzeczywistych, ani
„przykładowych", które wyglądają jak rzeczywiste.**

Konkretnie:

1. **Zakaz danych osobowych w repo.** Pliki seed zawierają wyłącznie dane fikcyjne
   (`Jan Przykładowy`, `jan@example.com`, domena `example.com` zarezerwowana przez IANA).
   W przeglądzie kodu jest to punkt obowiązkowy. Dług techniczny: dodanie testu
   wykrywającego wzorce PESEL/e-mail w seedach (zadanie `T-0x`).
2. **Minimalizacja zakresu.** Zbieramy: imię, nazwisko, e-mail, telefon, datę urodzenia,
   rozmiar koszulki (jeśli dotyczy), informacje o ograniczeniach zdrowotnych **tylko
   jeśli organizator ich potrzebuje do opieki**, zgodę na przetwarzanie, kontakt do osoby
   bliskiej. **PESEL nie jest zbierany domyślnie** — tylko jeśli wymaga tego konkretna
   pielgrzymka (np. ubezpieczenie) i po jawnej decyzji administratora; pole istnieje,
   ale domyślnie wyłączone.
3. **Podstawa prawna i zgody.** Formularz zapisu zawiera: klauzulę informacyjną
   (administrator, cel, podstawa, okres, prawa), checkbox zgody na przetwarzanie danych
   oraz **osobny, niezaznaczony domyślnie** checkbox na dane o zdrowiu (art. 9).
   Treść klauzul jest konfigurowalna per pielgrzymka (organizator może wstawić własną).
   Zgody są rejestrowane z datą, wersją treści i adresem IP.
4. **Retencja.** Dane uczestnika są usuwane (lub anonimizowane) **12 miesięcy po
   zakończeniu pielgrzymki**, automatycznie, zadaniem cyklicznym. Zadanie raportuje
   liczbę rekordów do usunięcia **przed** usunięciem (na wypadek pomyłki w konfiguracji).
   Organizator może skrócić okres, nie może go wydłużyć bez nowego ADR-a.
5. **Prawa użytkownika:** podgląd własnych danych i edycja danych kontaktowych
    w UI „Moje konto”. Eksport danych, wycofanie zgód i usunięcie konta
    **nie są samoobsługowe w UI** — realizowane są na wniosek użytkownika
    obsługiwanym przez administratora/organizatora (twarde usunięcie rekordu
    i powiązanych danych, z zachowaniem anonimowych statystyk).
    Wniosek obsługuje administrator z panelu; brak odpowiedzi w 30 dni jest błędem procesu.
6. **Dostęp do danych.** Reguły PocketBase zapewniają, że uczestnik widzi **wyłącznie
   własny rekord**, a organizator — uczestników **swojej pielgrzymki**. Dostęp do listy
   uczestników jest logowany (kto, kiedy, którą pielgrzymkę przeglądał). Logi dostępu
   są przechowywane 12 miesięcy.
7. **Backupy.** `pocketbase backup` codziennie (retencja 7 dniowych + 4 tygodniowych
   + 12 miesięcznych), dodatkowo przed każdym wdrożeniem. Backupy:
   - są **szyfrowane** (`age` lub `gpg`) przed wysłaniem poza serwer,
   - leżą w **dwóch miejscach**: na serwerze (dyski) i w zewnętrznym magazynie
     zgodnym z RODO (UE) — nie w publicznym bucketcie,
   - **restore jest testowany** co kwartał, na osobnym środowisku; procedura i wynik
     testu zapisywane w `docs/architecture/operacje.md`.
8. **Szyfrowanie:** HTTPS wymuszony (Caddy, HSTS), dane w spoczynku szyfrowane na
   poziomie dysku/wolumenu serwera. Pełne szyfrowanie bazy nie jest realizowane
   na poziomie aplikacji (SQLite go nie oferuje) — **jawnie przyjęty, udokumentowany
   dług**, którego spłatą jest szyfrowanie wolumenu i backupów.
9. **Logi.** Nie logujemy pełnych danych osobowych ani kodów OTP. Adresy e-mail
   w logach są maskowane (`j***@example.com`). Kody OTP nigdy nie trafiają do logów
   ani do odpowiedzi API (`request-otp` nie zwraca kodu — nawet w trybie dev;
   w dev kod trafia do konsoli serwera, nie do klienta).
10. **Transfer poza EOG:** zakazany. Wybór dostawcy e-mail (SMTP/API) musi uwzględniać
    lokalizację przetwarzania danych; preferujemy dostawców z UE lub z ważnymi
    klauzulami umownymi (SCC) i jawnie to odnotowujemy w `docs/architecture/`.
11. **Rejestr czynności przetwarzania (RCP)** prowadzony w `docs/architecture/rodo.md`:
    kategorie danych, cele, podstawy, odbiorcy, okresy retencji, środki bezpieczeństwa.
    Ten dokument jest aktualizowany **w tym samym PR-ze**, który zmienia model danych.

## Konsekwencje

### Pozytywne

- Jasna, audytowalna odpowiedzialność za dane — wiemy, gdzie są i jak długo.
- Automatyczna retencja eliminuje najczęstszy problem: „dane z 2019 nadal w bazie".
- Prawa użytkownika są realizowane przez aplikację (podgląd, edycja) oraz
  na wniosek obsługiwany przez administratora (eksport, wycofanie zgód,
  usunięcie konta) — nie procedurą mailową bez systemu.
- Repozytorium pozostaje wolne od danych osobowych — bezpieczne dla współpracy z agentami AI.

### Negatywne / koszty

- **Szyfrowanie backupu i testy restore to realna praca operacyjna** (skrypty, klucze,
  harmonogram, miejsce docelowe). Mitygacja: gotowe skrypty w `infra/scripts`, checklista.
- Automatyczne usuwanie danych może usunąć coś potrzebnego — mitygacja: raport przed
  usunięciem, okres karencji 30 dni na przywrócenie z backupu, log operacji.
- Rejestrowanie zgód z IP to dodatkowe dane osobowe; ograniczamy je do minimum
  (skrót IP, nie pełny adres).
- Pole PESEL istnieje w modelu, mimo że domyślnie wyłączone — świadomy kompromis
  na rzecz pielgrzymek wymagających ubezpieczenia.

### Neutralne

- Brak DPO: obowiązki wynikają z RODO, ale przy tej skali nie ma obowiązku wyznaczenia
  inspektora; dokumentacja w `docs/architecture/rodo.md` pełni rolę rejestru.
- Ocena skutków dla ochrony danych (DPIA) nie jest wymagana dla tego zakresu,
  ale prowadzimy analizę ryzyka w `docs/architecture/rodo.md` jako dobrą praktykę.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Chmura backendowa (Supabase Cloud / Firebase) | Transfer danych poza EOG, zależność od dostawcy, mniejsza kontrola nad kopiami; sprzeczne z wymogiem self-hostingu. |
| Trzymanie danych tylko w arkuszu Google organizatora | Brak kontroli dostępu, brak historii, brak możliwości realizacji praw użytkownika, dane w chmurze poza kontrolą administratora. |
| Brak automatycznej retencji (usuwanie ręczne) | W praktyce nigdy nie zostanie wykonane. |
| Zbieranie PESEL dla wszystkich | Naruszenie zasady minimalizacji; PESEL nie jest potrzebny do organizacji pielgrzymki. |
| Szyfrowanie całej bazy na poziomie aplikacji | SQLite nie wspiera tego natywnie; własna implementacja szyfrowania to ryzyko kryptograficzne większe niż zysk. Wolumen + szyfrowane backupy dają wystarczającą ochronę. |
| Logowanie pełnych adresów e-mail dla debugowania | Dane osobowe w logach krążą po systemach monitoringu i backupach, gdzie nikt ich nie kontroluje. Maskowanie jest tanie. |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) — baza i wolumen
- [ADR-0003](0003-auth-email-otp.md) — brak haseł, tokeny, kody OTP
- [ADR-0009](0009-cicd-github-actions.md) — backup przed wdrożeniem
- Dokumentacja: `docs/architecture/rodo.md`, `docs/architecture/operacje.md`
- Issues: `R-01`..`R-12`, `D-0x` (backupy)
