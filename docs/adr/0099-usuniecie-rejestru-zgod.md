# ADR-0099: Usunięcie rejestru zgód i minimalne pokazywanie zgód (wariant A)

- **Status:** Proponowany
- **Data:** 2026-12-17
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** #577, [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md), `docs/architecture/rodo.md`, `apps/admin/src/views/ConsentsView.vue`, `apps/api/hooks/consent.pb.js`

## Kontekst

Panel organizatora miał osobny ekran **„Rejestr zgód”** (`/zgody`): tabelę złożoną z pól
`participants` (typ zgody, wersja treści, data, źródło, zamaskowany e-mail), filtr uczestnika,
eksport `zgody-<pielgrzymka>.csv` i dialog zgody papierowej. Panel nie ma osobnej kolekcji zgód
([ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) § 3, `model-danych.md` § 3.4).

Ekran dublował informacje, które i tak są przy uczestniku, a rozbicie na typy, wersje i źródła
nie miało odbiorcy: organizatorzy to osoby nietechniczne, a zgody są zbierane raz w formularzu
zapisu. Właściciel podjął decyzję 2026-12-16 (#577): usunąć osobny rejestr i pokazywać zgody
minimalnie (wariant A), zgodnie z uproszczoną polityką RODO z [ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md).

W kodzie zostały też elementy martwe: endpoint `POST /api/ordynariat/consent/withdraw`
(nieużywany przez żadną aplikację), zgody papierowe oraz akcje audytu `export_consents`
i `create_consent`.

## Decyzja

Przyjmujemy wariant A: usuwamy osobny rejestr zgód, a zgody pokazujemy przy uczestniku jedną linią.

1. **Bez osobnego ekranu i bez znaczników per typ.** Znika trasa `/zgody`, pozycja menu,
   `ConsentsView.vue`, `PaperConsentDialog.vue` oraz część rejestru zgód w kliencie API.
   Karta uczestnika pokazuje jedną informację: „Zgody przyjęte: {data}” z `consent_at`
   albo „Brak zgód”. Bez rozbicia na typy, bez wersji, bez źródła.
2. **Eksport zostaje w eksporcie uczestników.** `ExportDialog` dostaje kolumnę „Zgody przyjęte”
   (data z `consent_at`, puste gdy brak). Nie ma osobnego eksportu zgód ani audytu `export_consents`.
3. **Zgody papierowe nieużywane - usuwamy** dialog i zapis `recordPaper`.
4. **Typy zgód i wersjonowanie znikają z panelu.** Pole `participants.consent_version`
   **zostaje** w modelu danych, a walidacja `CONSENT_VERSION` w `participantsValidate.pb.js`
   bez zmian: aplikacja pielgrzyma nadal wysyła wersję, a usunięcie pola wymagałoby zmiany
   kontraktu zapisu, schematów `packages/shared` i formularza w `apps/web`. To mniejsza,
   odwracalna zmiana: znika tylko prezentacja w panelu. `consent_custom_type` i `consent_source`
   również zostają w bazie (usunięcie kolumn zniszczyłoby dane), ale panel ich nie pokazuje.
5. **Dane o zdrowiu (art. 9) bez zmian.** Zapis `health_notes` bez `consent_health === true`
   jest odrzucany przez `participantsValidate.pb.js` (R-02). Po usunięciu rejestru organizator
   nie widzi zgody na zdrowie osobno - to akceptowalne, bo API nie pozwala zapisać danych
   o zdrowiu bez zgody. Nie ruszamy reguł ani formularza zapisu.
6. **Endpoint `consent/withdraw` usuwamy.** Jest martwym kodem ([ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md):
   brak samoobsługi konta), a wycofanie zgody na zdrowie nie czyściło `health_notes`.
   `POST /api/ordynariat/consent/withdraw` zwraca 404. Gdyby samoobsługa wróciła, to nowy ADR
   i nowy endpoint z kompletną obsługą danych o zdrowiu.
7. **Audyt:** migracja usuwa wartości `export_consents` i `create_consent` z `access_logs.action`
   (z `down`, który je przywraca). Stare wpisy logów wygasną z retencją. Nie kasujemy wierszy
   logów w migracji.

## Konsekwencje

### Pozytywne

- Mniej ekranów i mniej martwego kodu: znika nieużywany endpoint, dialog zgody papierowej
  i dwie akcje audytu.
- Organizator widzi przy uczestniku jedną, zrozumiałą informację zamiast tabeli typów i wersji.
- Brak zmian w zbieraniu zgód, w regułach art. 9 i w formularzu zapisu - ryzyko RODO nie rośnie.
- Zmiana jest odwracalna: pola zgód zostają w bazie, a `down` migracji przywraca akcje audytu.

### Negatywne / koszty

- Organizator nie widzi już rozbicia na zgodę na zdrowie i wizerunek ani wersji treści zgody;
  pełny dowód zgody zostaje w rekordzie uczestnika i w API.
- Zgoda papierowa nie ma już ścieżki w panelu - trzeba ją wprowadzić innym kanałem
  (albo wrócić do tematu nowym ADR-em, jeśli pojawi się realna potrzeba).
- Pole `consent_version` i `consent_custom_type` zostają w schemacie jako niespożywane przez
  panel - świadomy, mały dług do sprzątnięcia przy okazji zmiany modelu zgód.

### Neutralne

- `consent_at` jest jedną datą dla wszystkich zgód uczestnika - taka była już struktura rekordu.
- Wpis `request_deletion` w logu dostępu zostaje; wniosek o usunięcie to nadal funkcja panelu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić rejestr zgód (z filtrami i eksportem) | Dubluje dane uczestnika, a rozbicie na typy/wersje/źródło nie ma odbiorcy wśród organizatorów; właściciel wybrał wariant A |
| Znaczniki zgód per typ (zdrowie, wizerunek) przy uczestniku | Odrzucone w decyzji 1: art. 9 jest egzekwowany przy zapisie, a znaczniki sugerowałyby ręczną weryfikację, której panel nie ma |
| Pokazywać też wersję treści zgody obok daty | Odrzucone w decyzji 4: wersja jest szczegółem technicznym, nie informacją dla organizatora |
| Usunąć `consent_version` z modelu i kontraktu zapisu | Większa zmiana: migracja danych, `packages/shared`, formularz `apps/web`, dokumentacja `CONSENT_VERSION`; brak korzyści dla użytkownika panelu |
| Zostawić `consent/withdraw` i naprawić czyszczenie `health_notes` | Endpoint nie jest wywoływany z żadnej aplikacji, a samoobsługa wycofania zgody jest wyłączona przez ADR-0085 |
| Usunąć wiersze logów z `export_consents`/`create_consent` w migracji | Nieodwracalna utrata danych audytu; wpisy wygasną same z retencją, a `down` musi być symetryczny |

## Powiązane

- Issues: #577
- Dokumentacja: `docs/architecture/rodo.md`, `docs/architecture/model-danych.md`, [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0085](0085-brak-samoobslugowej-edycji-i-usuwania-konta.md)
