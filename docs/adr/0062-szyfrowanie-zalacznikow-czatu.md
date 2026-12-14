# ADR-0062: Szyfrowanie end-to-end załączników czatu (strumieniowe AES-GCM, klucz pliku w treści wiadomości)

- **Status:** Zatwierdzony
- **Data:** 2026-12-04
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** issue #354, [ADR-0060](0060-szyfrowanie-e2e-czatu.md), `packages/shared/src/crypto/`, `packages/api-client/src/e2ee/`, `apps/web/src/stores/chat.ts`, `apps/admin/src/stores/chat.ts`, `packages/ui/src/components/chat/`, `apps/api/hooks/chatMessages.pb.js`
- **Uzupełnia:** ADR-0060 (sekcja „Poza zakresem": załączniki); pozostałe ustalenia ADR-0060 bez zmian.

## Kontekst

ADR-0060 szyfruje treść wiadomości, ale załączniki (do 200 MB) leżą jawnie w `pb_data`.
Wyciek bazy albo backupu ujawnia zdjęcia i dokumenty z rozmów. Wymagania (#354):

- plik szyfrowany na urządzeniu przed wysłaniem, osobny klucz na plik, klucz nie jako jawne pole;
- pliki do 200 MB bez ładowania całości do pamięci przy szyfrowaniu;
- miniatury generowane i szyfrowane lokalnie;
- push bez nazwy pliku; zero nowych zależności (WebCrypto jak w ADR-0060).

## Decyzja

**Przyjmujemy szyfrowanie każdego załącznika osobnym losowym kluczem AES-256-GCM, w kawałkach po 1 MiB,
z kluczem i metadanymi pliku zapisanymi w zaszyfrowanej treści wiadomości (`f` w kopercie ADR-0060).**

1. **Koperta wiadomości** (ADR-0060 pkt 4, „miejsce na rozszerzenia"): `{"v":1,"t":"<podpis>","f":[...]}`.
   Wpis pliku: `id` (prefiks nazwy w magazynie, `file0`…), `name`, `type` (MIME), `size`, `key` (surowy klucz,
   base64), `nonce` (8 B, base64), opcjonalnie `thumb` (`id`, `nonce`, `type`) — miniatura tym samym kluczem
   z innym prefiksem nonce. Stare klienty czytają `t` i pomijają `f`.
2. **Format pliku** (`ordynariat-file-v1`): ciąg kawałków; jawny kawałek 1 MiB (ostatni krótszy, plik pusty =
   jeden pusty kawałek). Każdy kawałek: AES-256-GCM, nonce = `nonce(8) ‖ indeks(4, big-endian)`,
   AAD = `ordynariat-file-v1|<indeks>|<1 dla ostatniego, inaczej 0>`. Indeks w nonce i AAD wyklucza
   przestawienie kawałków, flaga ostatniego wyklucza obcięcie pliku na granicy kawałka. Narzut 16 B na kawałek.
3. **Magazyn:** plik trafia do PocketBase jako `file<i>.bin` / `thumb<i>.bin`, `application/octet-stream`;
   nazwa, typ i treść tylko w kopercie. Typ wiadomości dla zaszyfrowanych załączników to `file`
   (rodzaj — zdjęcie, wideo — wynika z `type` w kopercie, nie z metadanych serwera).
4. **Miniatury:** zdjęcia → miniatura ≤ 320 px (WebP) na urządzeniu, zaszyfrowana jako `thumb<i>.bin`.
   Wideo i dokumenty bez miniatury (karta z ikoną i nazwą po odszyfrowaniu koperty).
5. **Serwer** (hook): wiadomość z załącznikami musi mieć szyfrogram, a nazwy plików mieć postać `file<i>.bin` / `thumb<i>.bin`
   (jawny załącznik ze starego klienta → komunikat „Zaktualizuj aplikację", jak tekst w ADR-0060).
   Push dla zaszyfrowanej wiadomości już dziś nie niesie treści ani nazwy pliku (ADR-0060 pkt 9).
6. **Odczyt:** klient pobiera szyfrogram (token pliku jak dotąd; nieczłonek dostaje 403/404 z reguł pliku),
   odszyfrowuje strumieniowo kawałek po kawałku do `Blob` i pokazuje przez `URL.createObjectURL`
   (zwalniany po odmontowaniu). Zdjęcia w czacie z miniatury; pełny plik przy otwarciu. Klucze plików
   żyją tylko w pamięci po odszyfrowaniu koperty. Pobranie szyfrogramu podpisuje token plików
   (`POST /api/files/token`, ważny 180 s; PocketBase nie przyjmuje tokenu sesji dla plików chronionych).
   CSP: `img-src` i `media-src` już mają `blob:`; `frame-src` dostaje `blob:` dla podglądu PDF.
7. **Cache i kolejka:** cache wiadomości w IndexedDB trzyma szyfrogram koperty (ADR-0060 pkt 11), więc
   także klucze plików tylko w postaci zaszyfrowanej. Pliki nie są wysyłane z kolejki offline (bez zmian:
   wysyłka plików wymaga sieci); pobrany szyfrogram pliku nie jest zapisywany jawnie na dysku.
8. **Wiadomości sprzed wdrożenia:** załączniki jawne zostają jawne i działają jak dotąd.

## Konsekwencje

### Pozytywne
- Kopia `pb_data`, backup i operator widzą tylko szyfrogram plików, bez nazw i typów.
- Bez nowej kolumny i migracji schematu: klucze w istniejącym szyfrogramie wiadomości.
- Klucz per plik: przekazanie pliku dalej w przyszłości nie wymaga ujawniania klucza pokoju.

### Negatywne / koszty
- Odszyfrowany plik trafia do `Blob` w pamięci przeglądarki (Chrome przenosi duże bloby na dysk,
  Safari nie zawsze): na telefonie odtwarzanie wideo blisko 200 MB może być ciężkie. Strumieniowe
  odtwarzanie przez Service Worker — do ponownej oceny po pomiarach na telefonach.
- Szyfrowanie przy wysyłce składa szyfrogram w `Blob` przed uploadem (PocketBase przyjmuje multipart,
  bez strumienia żądania); pamięć szczytowa ≈ rozmiar pliku, nie wielokrotność.
- Miniatur wideo brak (wymagałoby dekodowania klatki na telefonie przy każdej wysyłce).
- Limit 10 plików na wiadomość obejmuje miniatury: wiadomość ma do 5 zdjęć z miniaturami.

### Neutralne
- Metadane widoczne dla serwera: nadawca, czas, pokój, liczba i rozmiar plików (poza zakresem #354).
- Klient nie ufa nazwie pliku w magazynie: mapowanie `id` → plik po prefiksie przed `_` (PocketBase dopisuje `_<10 znaków>`; nazwom krótszym niż 3 znaki dokleja losowe znaki bez separatora, więc `f0` byłoby niejednoznaczne z `f1` + cyfra).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Szyfrowanie kluczem pokoju (bez klucza per plik) | Prostsze, ale rotacja klucza i przyszłe przekazywanie plików wymagałyby ponownego szyfrowania. |
| Nowe pole `file_keys` w rekordzie, szyfrowane osobno | Nowa migracja i drugi szyfrogram; koperta ADR-0060 ma miejsce na rozszerzenia. |
| Jeden AES-GCM na cały plik | Wymaga całego pliku w pamięci (200 MB) i limitu WebCrypto. |
| Biblioteka (np. libsodium secretstream) | Nowa zależność; WebCrypto z nonce = prefiks ‖ licznik i flagą ostatniego daje te same gwarancje. |
| Odszyfrowanie w Service Workerze (strumień do `<video>`) | Złożoność i różnice między przeglądarkami; najpierw pomiary. |

## Powiązane

- Issue #354, ADR-0060, ADR-0048 (czat), ADR-0012 (push).
- Konstrukcja STREAM (Hoang, Reyhanitabar, Rogaway, Vizár 2015): nonce z licznikiem i flagą ostatniego segmentu.
