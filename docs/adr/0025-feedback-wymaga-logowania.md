# ADR-0025: Ankieta opinii wymaga logowania

- **Status:** Zatwierdzony
- **Data:** 2026-11-02
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-02), agent implementujący
- **Dotyczy:** `apps/api/hooks/feedback.pb.js`, `apps/web/src/views/AnonymousFeedbackView.vue`, `apps/web/src/stores/feedback.ts`, `packages/api-client/src/repositories.ts`, [`ADR-0024`](0024-anonimowy-feedback-i-zgloszenia.md)

## Kontekst

ADR-0024 przyjął, że ankieta opinii jest w pełni publiczna: `createRule` kolekcji
`feedback` nie wymaga konta, a formularz był dostępny bez logowania. W praktyce
publiczny zapis bez żadnej bramki to otwarte wejście na spam i nadużycia, a treść
opinii może zawierać dane osobowe wpisane przez nadawcę.

Wymagania są następujące:

- wysłanie ankiety wymaga zalogowania (kod OTP), także przez API - nie tylko w UI,
- rekord opinii nadal **nie** zawiera relacji do konta, pielgrzymki, adresu IP ani
  tokenu, więc nie da się go powiązać z autorem,
- zgłoszenia błędów w pieśniach (`song_report`) pozostają publiczne i nie wymagają
  logowania,
- przełącznik `anonymous_enabled` w `feedback_settings` nadal steruje widocznością
  formularza i menu,
- brak nowych zależności i brak zmian w schemacie kolekcji.

## Decyzja

Przyjmujemy, że ankieta `anonymous_survey` wymaga zalogowanej sesji przy zapisie,
ale sam rekord pozostaje anonimowy.

1. **Hook API.** `onRecordCreateRequest` dla `feedback` sprawdza kolejno:
   źródło żądania, obecność `e.auth` (lub `requestInfo().auth`) oraz flagę
   `feedback_settings.anonymous_enabled`. Brak sesji kończy się
   `ApiError(401, 'Zaloguj się, aby dodać opinię.')`, wyłączona ankieta -
   `ApiError(403, ...)`. Błąd odczytu ustawień oznacza „wyłączone” (fail-closed).
   `song_report` przechodzi bez tokenu i bez sprawdzania flagi.
2. **Repozytorium API.** `FeedbackRepository.create` wysyła token sesji tylko dla
   `source = anonymous_survey`; dla `song_report` wysyła pusty token, jak dotąd.
3. **UI.** `AnonymousFeedbackView` renderuje formularz wyłącznie po zalogowaniu i
   przy włączonym przełączniku. Bez sesji pokazuje kartę „Aby dodać opinię,
   zaloguj się” z przyciskiem do widoku `logowanie`. Pozycja w menu pojawia się
   tylko przy `anonymousEnabled && session.isAuthenticated`.
4. **Store.** `submitAnonymous` ma defensywną bramkę: bez sesji nie wywołuje
   repozytorium i ustawia komunikat błędu. `submitSongReport` pozostaje bez zmian.
5. **Treść informacji.** Komunikat o anonimowości mówi wprost: logowanie jest
   wymagane, ale rekord nie zawiera identyfikatora konta ani adresu IP i nie da
   się go z kontem powiązać.

## Konsekwencje

### Pozytywne

- Publiczny zapis opinii znika; spam wymaga założenia konta OTP.
- Anonimowość rekordu pozostaje techniczna: brak pól wiążących opinię z kontem.
- Zgłoszenia pieśni nadal są szybkie i dostępne bez logowania.
- Przełącznik administracyjny działa bez zmian.

### Negatywne / koszty

- Użytkownik musi przejść logowanie OTP, zanim doda opinię; to dodatkowy krok
  w terenie, gdzie zasięg bywa słaby.
- Samo konto jest znane systemowi w chwili zapisu, więc anonimowość opiera się na
  braku powiązania w rekordzie, a nie na braku sesji. Administrator nie może
  odtworzyć autora z danych kolekcji.
- Nadal nie ma limitu liczby opinii na konto; ewentualny follow-up poza tym ADR.

### Neutralne

- Schemat kolekcji `feedback` i `feedback_settings` nie zmienia się.
- `feedback` nadal nie jest cache'owane i nie trafia do localStorage.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Pozostawienie publicznego zapisu (ADR-0024) | Brak jakiejkolwiek bramki przed spamem i nadużyciami. |
| Tylko bramka w UI bez hooka | Publiczny `createRule` pozwala ominąć UI bezpośrednim żądaniem. |
| Relacja `user` w rekordzie | Łamie anonimowość i pozwala powiązać opinię z osobą. |
| Logowanie także dla zgłoszeń pieśni | Zgłoszenia mają być szybkie; nie zawierają danych konta. |
| Nowa kolekcja na opinie zalogowanych | Duplikacja schematu i reguł bez korzyści. |

## Powiązane

- [`ADR-0024`](0024-anonimowy-feedback-i-zgloszenia.md) - zastąpiony w części
  dotyczącej publicznego zapisu ankiety
- [`rodo.md`](../architecture/rodo.md) § 2, 3, 5
- [`model-danych.md`](../architecture/model-danych.md) § 3.18-3.19
