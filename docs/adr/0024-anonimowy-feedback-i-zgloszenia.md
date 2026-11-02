# ADR-0024: Anonimowy feedback i zgłoszenia treści

- **Status:** Zastąpiony przez ADR-0025
- **Data:** 2026-11-02
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-02), agent implementujący
- **Dotyczy:** `apps/api/migrations/1751001500_feedback.js`, `apps/api/hooks/feedback.pb.js`, `apps/web/src/views/AnonymousFeedbackView.vue`, `docs/architecture/rodo.md`

## Kontekst

Uczestnicy potrzebują miejsca na anonimową opinię o pielgrzymce i aplikacji oraz
szybkiego zgłoszenia błędu w konkretnej pieśni. Dotychczas nie było kolekcji,
która przyjmuje takie wiadomości. Zwykłe kolekcje użytkownika wymagają konta i
relacji `user`, co uniemożliwia prawdziwą anonimowość i pozwala skorelować
odpowiedź z konkretną osobą lub jednostką.

Wymagania:

- ankieta anonimowa: brak identyfikatora użytkownika, pielgrzymki, adresu IP i
  tokenu w rekordzie,
- administrator ręcznie odblokowuje możliwość anonimowej opinii; domyślnie jest
  wyłączona,
- zgłoszenie błędu w pieśni jest dostępne niezależnie od ankiety,
- wymagana świadoma kategoria z listy oraz treść; pozostałe pola opcjonalne,
- możliwość wysłania wielu opinii,
- długi tekst i opcjonalne dane samoopisowe: uczelnia wojskowa (WAT, LAW, AWL,
  AMW, UMED, inna, nie chcę podawać), płeć, wiek,
- brak nowych zależności.

## Decyzja

Przyjmujemy, że opinie i zgłoszenia trafiają do jednej kolekcji `feedback`, a
widoczność ankiety steruje osobna kolekcja `feedback_settings`.

1. **`feedback`** ma pola `source` (`song_report` albo `anonymous_survey`),
   `category` (10 kategorii opinii + `song_report`), `message` (wymagane, do
   10 000 znaków), opcjonalne `song_slug`/`song_title` oraz opcjonalne
   `university`, `university_other`, `gender`, `age`. **Nie ma** relacji
   `user`, `pilgrimage`, pola IP ani tokenu sesji. Rekord nie pozwala ustalić,
   kto go wysłał.
2. **`feedback_settings`** to pojedynczy rekord `{ anonymous_enabled: bool }`.
   Odczyt jest publiczny (aplikacja musi wiedzieć, czy pokazać menu), zapis
   tylko admin. Brak rekordu oznacza `false`; administrator włącza opinię,
   tworząc lub edytując rekord w panelu PocketBase.
3. **Reguły i hook.** `createRule` w `feedback` jest publiczna, bo ankieta jest
   anonimowa. Hook `onRecordCreateRequest` odrzuca `anonymous_survey` z kodem
   403, gdy `anonymous_enabled` nie jest `true`. `song_report` przechodzi zawsze.
   Odczyt, edycja i usuwanie są tylko dla admina.
4. **UI.** Pozycja „Anonimowa opinia” w menu pojawia się tylko przy włączonym
   ustawieniu. Formularz zawiera informację o anonimowości i braku powiązania z
   kontem/jednostką, wymaganą kategorię, długi tekst, opcjonalne pola z
   domyślnym „nie chcę podawać” oraz notkę o możliwości wysłania wielu opinii.
5. **Zgłoszenie pieśni.** W widoku utworu jest lekko wyróżniony przycisk
   „Zgłoś błąd”, który otwiera formularz z treścią i zapisuje rekord
   `source = song_report` z slugiem i tytułem pieśni. Zgłoszenie nie zawiera
   danych konta.
6. **Testy.** Migracja i hook są sprawdzane na czystej bazie PocketBase,
   repozytorium API na kontrakcie create/settings, a formularz w Vitest.
   Docelowo E2E sprawdza ukrycie menu, odblokowanie i wysłanie opinii.

## Konsekwencje

### Pozytywne

- Anonimowość jest techniczna, nie tylko deklarowana: rekord nie ma pól, które
  pozwalają powiązać go z kontem, pielgrzymką lub jednostką.
- Administrator jednym rekordem włącza lub wyłącza ankietę bez wdrożenia.
- Zgłoszenia pieśni są szybkie i nie wymagają logowania.
- Jedna kolekcja obsługuje opinie i błędy treści.

### Negatywne / koszty

- Publiczny `create` bez konta wymaga ochrony przed spamem; na tym etapie nie ma
  limitu (potencjalny follow-up z limitem po hashu IP, poza kolekcją).
- Administrator musi ręcznie utworzyć rekord `feedback_settings`; brak rekordu
  oznacza wyłączoną opinię.
- Opcjonalna uczelnia jest daną samoopisową; nie można jej traktować jako
  potwierdzonej afiliacji.
- Treść opinii może zawierać dane osobowe wpisane przez użytkownika; rejestr
  RODO przewiduje retencję 12 miesięcy.

### Neutralne

- `feedback` nie jest cache'owane; dane osobowe i opinie nie trafiają do
  localStorage.
- Kategorie opinii są stałe w schemacie i interfejsie.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zwykła kolekcja z `user` | Uniemożliwia anonimowość i pozwala skorelować opinię z osobą. |
| Osobne kolekcje opinii i zgłoszeń | Dwa razy więcej reguł, migracji i kodu UI bez korzyści. |
| Flaga w konfiguracji Vite | Wymaga przebudowy i wdrożenia, a administrator ma odblokować ręcznie. |
| Tylko opinia bez zgłoszeń pieśni | Nie rozwiązuje szybkiego raportowania błędów treści. |
| Wymagane wszystkie pola demograficzne | Zbędna zbieralność danych i sprzeczność z minimalizacją. |

## Powiązane

- [`model-danych.md`](../architecture/model-danych.md) § 3.18-3.19
- [`rodo.md`](../architecture/rodo.md) § 2, 3, 5
- [`api.md`](../architecture/api.md) - przykłady `feedback`
