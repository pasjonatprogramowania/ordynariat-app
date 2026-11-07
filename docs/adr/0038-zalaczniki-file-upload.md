# ADR-0038: Załączniki jako pliki PocketBase (file picker w panelu)

- **Status:** Zatwierdzony
- **Data:** 2026-11-07
- **Decydenci:** właściciel produktu (decyzja w zadaniu: file picker zamiast ręcznego URL-a)
- **Dotyczy:** `apps/api/migrations/1751002500_attachments.js`, `packages/shared` (typy, mapery), `packages/api-client` (multipart, `buildFileUrl`), `apps/admin` (QFile w dialogach), `apps/web` (adres pliku), `docs/architecture/model-danych.md`
- **Realizuje:** [ADR-0002](0002-backend-pocketbase.md) (model danych), [ADR-0014](0014-kontrakt-warstwy-danych.md) (kontrakt warstwy danych), [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md) (dokumenty per pielgrzymka)

## Kontekst

Organizator dodawał załączniki, wklejając ręcznie adres pliku (`file_url`,
`image_url`). To wymagało wcześniejszego umieszczenia pliku na serwerze
i prowadziło do martwych linków przy każdej literówce. ADR-0028 odroczył
upload „do osobnej decyzji o przechowywaniu" - ta decyzja zapada tutaj.

## Decyzja

1. **Storage: PocketBase FileField**, bez osobnego serwisu plików:
   - `pilgrimage_documents.file` - max 1 plik, PDF/DOC/DOCX, `maxSize` ~20 MB,
   - `news.image` - max 1 plik, JPEG/PNG/WEBP/GIF, `maxSize` ~5 MB,
   - `news.file` - max 1 plik, PDF/DOC/DOCX, `maxSize` ~20 MB.
2. **Pola URL zostają jako fallback** dla linków zewnętrznych (`file_url`,
   `image_url`). Rekord bez pliku i bez URL-a znaczy „w przygotowaniu"
   (tak jak dotąd sam brak URL-a).
3. **Pierwszeństwo ma plik ze storage**: aplikacje budują adres
   `/api/files/{kolekcja}/{id}/{nazwa}` (helper `buildFileUrl`) i używają
   go przed `fileUrl`/`imageUrl`.
4. **Wysyłka wyłącznie multipart** (`createWithFile(s)`/`updateWithFile(s)`);
   JSON-owe `create`/`update` działają jak dotąd. Bez plików formularz
   nie tworzy `FormData`.
5. **Walidacja dwóch warstw**: QFile filtruje po `accept`, a przed wysyłką
   sprawdzany jest typ i rozmiar; serwer (migracja: `mimeTypes`, `maxSize`)
   i tak odrzuci niepoprawny plik.

## Konsekwencje

### Pozytywne

- Koniec z ręcznym wklejaniem adresów i martwymi linkami; plik jedzie razem
  z rekordem, nie osobną ścieżką.
- Zero nowych zależności i zero nowego serwisu - storage jest częścią
  PocketBase, którego już używamy (backup `pb_data` obejmuje pliki).

### Negatywne / koszty

- **Pliki mogą zawierać dane osobowe** (np. skan zgody w dokumencie, twarz
  na zdjęciu aktualności). Plik jest częścią rekordu treści, więc widzi go
  każdy, kto widzi rekord (reguły kolekcji, bez osobnych reguł per plik).
  Organizator odpowiada za to, co wgrywa; RODO: pole `file`/`image`
  traktujemy jak treść rekordu, nie jak dane osobowe per se.
- **Retencja**: usunięcie rekordu nie kasuje fizycznie pliku od razu -
  sprzątanie należy do retencji plików PocketBase; raporty retencji (R-03)
  liczą rekordy, nie bajty w storage.
- **Cache**: w `localStorage` lądują wyłącznie nazwy plików (stringi
  w rekordzie), nigdy bloby. Podgląd pliku wymaga sieci - offline działa
  komunikat, nie pusta strona (jak dotąd z URL-ami).
- **Brak usuwania samego pliku** (zostaje nazwa po stronie serwera):
  podmiana działa (nowy upload nadpisuje), a wyczyszczenie pola wymaga
  osobnej decyzji - na razie nie jest wspierane w UI.

### Neutralne

- Limity (`maxSize`, `mimeTypes`) żyją w trzech miejscach: migracja
  (wiążąca), `ATTACHMENT_*` w panelu (UX) i ten ADR (dokumentacja).
  Zmiana limitu = zmiana we wszystkich trzech.
- `fileUrl`/`imageUrl` nie znikają - stare linki zewnętrzne działają dalej.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobny serwis plików (S3, CDN) | Koszt, sekret, synchronizacja uprawnień z regułami kolekcji; skala (kilka plików per pielgrzymka) tego nie uzasadnia |
| Ścieżki `/documents/...` w `public/` budowane przez CI | Wraca ręczne wgrywanie przez developera przy każdym pliku; organizator dalej nie doda nic sam |
| Zapis pliku jako base64 w polu tekstowym | Rozsadza rekordy i cache `localStorage`; FileField jest do tego stworzony |
| Kasowanie `file_url`/`image_url` po dodaniu plików | Złamałoby istniejące linki zewnętrzne (np. dokumenty na stronach diecezji) |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) - PocketBase, REST, model danych
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) - minimalizacja, retencja
- [ADR-0014](0014-kontrakt-warstwy-danych.md) - kontrakt warstwy danych, brak SDK
- [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md) - dokumenty per pielgrzymka (upload był odroczony)
- Migracja: `apps/api/migrations/1751002500_attachments.js`
