# ADR-0100: Zdjęcie wydarzenia w planie pielgrzymki

- **Status:** Proponowany
- **Data:** 2026-12-17
- **Zweryfikowano z kodem:** 2026-12-17 (master 2743d87)
- **Decydenci:** właściciel produktu (issue #574) / agent w zadaniu orkiestracji
- **Dotyczy:** `apps/api/migrations/1751010500_events_image.js`, `packages/shared` (typy, schemat, maper), `packages/api-client` (`EventsRepository`), `apps/admin` (dialog wydarzenia, plan, podgląd), `apps/web` (plan, wydarzenie), `docs/architecture/model-danych.md`, issue #574
- **Realizuje:** [ADR-0038](0038-zalaczniki-file-upload.md) (załączniki jako pliki PocketBase), [ADR-0002](0002-backend-pocketbase.md) (model danych), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (minimalizacja i retencja)

## Kontekst

Wydarzenia planu pielgrzymki (msze, zbiórki, miejsca odpoczynku) nie mają
dziś żadnego obrazu: organizator może wpisać tylko nazwę miejsca, adres
i współrzędne. Przy zdjęciach miejsc, mapek pomocniczych czy punktów zbiórki
organizator musi wklejać link zewnętrzny albo rezygnować z obrazu.

Wzorzec załączników już istnieje (ADR-0038): `news.image`,
`pilgrimage_documents.file` i `chat_messages.attachments` to pola plikowe
PocketBase obsługiwane przez `createWithFiles`/`updateWithFiles`. Ten ADR
rozszerza go na plan pielgrzymki. Zmienia punkt 1 ADR-0038 (lista pól
plikowych) oraz jego konsekwencję negatywną „brak usuwania samego pliku”:
dla `events.image` usuwanie zdjęcia jest częścią zakresu.

Ograniczenia, które muszą być spełnione:

- plan czyta się w terenie, często offline i na telefonie 360–390 px;
- pliki innych kolekcji z uploadem są `protected: true` (R-07) i wymagają
  tokenu z `POST /api/files/token`;
- rekord `events` jest publiczny tylko dla opublikowanego planu
  (`pilgrimage.status = "published" && day.is_published = true`), a panel
  i aplikacja pielgrzyma wymagają zalogowania;
- w repo nie ma miejsca na binarki testowe (E2E generuje obraz w pamięci).

## Decyzja

Przyjmujemy pole plikowe `events.image` (FileField PocketBase) jako obraz
wydarzenia w planie pielgrzymki.

1. **Pole i kolekcja:** `events.image` w migracji
   `1751010500_events_image.js` - `maxSelect: 1`, `maxSize: 5242880` (5 MB),
   `mimeTypes: image/jpeg, image/png, image/webp, image/gif` (bez SVG, bo SVG
   może zawierać skrypt - XSS). Pole opcjonalne; puste = wydarzenie bez zdjęcia.
2. **Tylko `events`, nie `plan_days`:** zdjęcie dotyczy konkretnej pozycji
   planu (miejsce, zbiórka), a nie dnia. Dzień ze zdjęciem wymagałby drugiego
   pola i osobnej decyzji - poza zakresem tego ADR.
3. **Ochrona pliku:** `protected: true`, tak jak `news.image`,
   `pilgrimage_documents.file` i `chat_messages.attachments` (R-07).
   Klient buduje adres przez `buildFileUrl` z tokenem plików uzyskanym przez
   `ensureFileToken`; anonimowe żądanie pliku kończy się 404/401/403.
4. **Wysyłka:** multipart przez `EventsRepository.createWithFiles` /
   `updateWithFiles` (`recordFormData`); JSON-owe `create`/`update` działają
   jak dotąd. Klient konwertuje zdjęcie do WebP przed wysłaniem
   (`toWebpFile`, wzorzec `NewsFormDialog`), a serwer i tak egzekwuje
   `mimeTypes`/`maxSize`.
5. **Podmiana i usuwanie:** nowy plik zastępuje stary. Usunięcie zdjęcia
   wysyła jawnie `image: ''` (puste pole czyści wartość) - zwykła aktualizacja
   bez pliku **nie** kasuje istniejącego zdjęcia. Zachowanie czyści potwierdza
   test integracyjny na PocketBase.
6. **Wyświetlanie:** szczegóły wydarzenia w aplikacji pielgrzyma
   (`EventView.vue`, `q-img` z zachowaniem proporcji, `loading="lazy"`,
   `alt` = tytuł), miniatura przy wydarzeniu w liście planu (`PlanView.vue`),
   miniatura w wierszu planu w panelu i ten sam obraz w podglądzie
   pielgrzyma (`PilgrimPlanPreview.vue`). Brak zdjęcia = brak `img` i brak
   ramki (żadnego pustego `q-img`).
7. **Offline:** w cache (IndexedDB/localStorage) ląduje wyłącznie nazwa pliku
   w rekordzie, nigdy blob. Bez sieci obraz pokazuje placeholder
   (wbudowany stan błędu `q-img`), a nie ikonę złamanego obrazka.

## Konsekwencje

### Pozytywne

- Organizator wgrywa zdjęcie z dysku - koniec z ręcznymi adresami
  i martwymi linkami w planie.
- Zero nowych zależności i nowych usług: storage jest częścią PocketBase.
- Ten sam wzorzec co aktualności i dokumenty: jedna ścieżka multipart,
  jedna ochrona plików, jeden komponent podglądu.

### Negatywne / koszty

- **Zdjęcia mogą przedstawiać osoby.** Plik jest częścią rekordu treści
  publikowanego pielgrzymom; organizator odpowiada za to, co wgrywa.
  RODO: zdjęcie traktujemy jak treść rekordu (jak ADR-0038), a instrukcja dla
  organizatora jest w przewodniku; nie dodajemy nowego pola na dane osobowe.
- **Retencja:** usunięcie zdjęcia odczepia plik od rekordu, a usunięcie
  rekordu wydarzenia zostawia sprzątanie plików retencji PocketBase.
  Raporty retencji liczą rekordy, nie bajty storage.
- **Osobny token:** pliki chronione wymagają `POST /api/files/token` przed
  pokazaniem obrazu; w offline token wygasa i obraz wymaga sieci.
- **Jeden więcej punkt limitu:** plan ma limit 5 MB na zdjęcie - duże zdjęcia
  z telefonu trzeba przekonwertować (WebP to robi).

### Neutralne

- Limity żyją w trzech miejscach: migracja (wiążąca), `ATTACHMENT_*`
  w panelu (UX) i ten ADR (dokumentacja). Zmiana limitu = zmiana we wszystkich.
- `image` jest nazwą pliku w rekordzie (string), więc cache aplikacji
  przechowuje tylko string - tak jak dla `news.image`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Plik publiczny (bez `protected`) | Każdy z URL-em widzi plik, także szkic planu i wydarzenia spoza pielgrzymki; sprzeczne z R-07 i innymi uploadami |
| Zdjęcie w `plan_days` zamiast `events` | Przykłady z issue (punkt zbiórki, miejsce) to wydarzenia; dzień bez zdjęcia nie potrzebuje nowego pola |
| Link URL w polu tekstowym (`image_url`) | Wraca ręczne wgrywanie i martwe linki - dokładnie problem rozwiązany przez ADR-0038 |
| Osobny serwis plików / CDN | Koszt, sekret i synchronizacja uprawnień; skala kilku zdjęć na pielgrzymkę tego nie uzasadnia |
| Kasowanie zdjęcia przez ponowne utworzenie rekordu | Traci historię, sortowanie i identyfikator; puste `image: ''` wystarcza i jest testowalne |

## Powiązane

- Issues: #574
- [ADR-0038](0038-zalaczniki-file-upload.md) - załączniki jako pliki PocketBase (rozszerzony: `events.image`, usuwanie pliku)
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) - minimalizacja, retencja, RODO
- Migracje: `apps/api/migrations/1751002500_attachments.js`, `1751007700_protect_private_files.js`
- Dokumentacja: `docs/architecture/model-danych.md` § 3.8
