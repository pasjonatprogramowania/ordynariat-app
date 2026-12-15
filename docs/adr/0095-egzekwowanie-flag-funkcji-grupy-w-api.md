# ADR-0095: Egzekwowanie flag funkcji grupy w API (hooki zamiast reguł kolekcji)

- **Status:** Proponowany
- **Data:** 2026-12-15
- **Decydenci:** agent (ścieżka B fali 3), do akceptacji właściciela w PR
- **Dotyczy:** #529, [ADR-0093](0093-flagi-funkcji-per-grupa.md) pkt 6, [ADR-0041](0041-opiekun-grupy-jako-relacja.md), [ADR-0042](0042-rola-opiekuna-grupy.md), `apps/api/hooks/_groupFeatures.pb.js`, `apps/api/hooks/lib/groupFeatures.js`

## Kontekst

ADR-0093 wprowadził `groups.disabled_features` i ukrycie wyłączonych zakładek w aplikacji
pielgrzyma. Pkt 6 odłożył blokadę po stronie API: do teraz użytkownik znający adresy
endpointów może dalej czytać i zapisywać dane wyłączonej funkcji (#529).

Ograniczenia:

- Reguły kolekcji czatu mają po kilkaset znaków i kilka gałęzi (uczestnik pokoju, opiekun, admin,
  rozmowy prywatne). Warunek „grupa użytkownika w tej pielgrzymce **nie** ma funkcji X na liście”
  wymaga zaprzeczenia istnienia rekordu w `@collection.participants` i porównania pola wielokrotnego
  wyboru. Filtry PocketBase nie mają `NOT EXISTS`; semantyka operatorów bez `?` dla pól
  wielowartościowych (wszystkie elementy) daje błędny wynik dla pustej listy.
- Część funkcji ma własne trasy (`/api/ordynariat/chat/*`, wyszukiwanie i Workers AI asystenta),
  których reguły kolekcji nie obejmują.
- Czat używa realtime (SSE), więc blokada musi objąć subskrypcje.

## Decyzja

Przyjmujemy egzekwowanie flag w hookach JSVM (`_groupFeatures.pb.js` + `lib/groupFeatures.js`; podkreślnik = plik ładowany przed innymi hookami, więc odmowa poprzedza walidację i skutki uboczne),
bez zmian reguł kolekcji i bez migracji.

1. **Kogo dotyczy.** Konto z kolekcji `users`:
   - rola `user` (pielgrzym): grupa z `participants` dla `user = auth.id`,
     `pilgrimage = auth.assigned_pilgrimage`, `status != "cancelled"` — to ta sama pielgrzymka,
     którą reguły kolekcji udostępniają pielgrzymowi;
   - rola `opiekun`: `users.guardian_group` (tak jak w aplikacji, `stores/groupFeatures.ts`).

   Superadmin (`is_superadmin`), admin pielgrzymki, superuser PocketBase, konta techniczne
   (`push_worker`, `media_worker`) i anonim nie podlegają flagom. Brak grupy, brak zapisu albo
   błąd odczytu grupy = wszystkie funkcje włączone (ADR-0093: brak danych = włączone).
2. **Mapowanie funkcji na API.**

   | Funkcja | Kolekcje | Trasy własne |
   | --- | --- | --- |
   | `chat` | wszystkie `chat_*` | `/api/ordynariat/chat/*` |
   | `nagrania` | `recordings`, `recording_categories`, `recording_sources` | — |
   | `dysk` | `drive_links` | — |
   | `dokumenty` | `pilgrimage_documents` | — |
   | `asystent` | — | `/api/ordynariat/assistant/*`, `/api/ordynariat/ai/cloudflare/*` |
   | `msza`, `tlumacz` | — | — (brak własnego API; ukrycie w UI wystarcza) |

   Panel admina (`/api/ordynariat/admin/*`) nie jest objęty.
3. **Punkty kontroli.** Dla kolekcji z tabeli: `onRecordsListRequest`, `onRecordViewRequest`,
   `onRecordCreateRequest`, `onRecordUpdateRequest`, `onRecordDeleteRequest` (obejmują też
   `/api/batch`) oraz `onFileDownloadRequest`. Dla tras własnych: globalny middleware
   `routerUse` po prefiksie ścieżki. Realtime: `onRealtimeSubscribeRequest` odrzuca subskrypcję
   tematu kolekcji wyłączonej funkcji, a `onRealtimeMessageSend` nie wysyła zdarzeń takiej
   kolekcji do klienta, któremu funkcję wyłączono po subskrypcji.
4. **Odpowiedź.** `403` z komunikatem „Ta funkcja jest wyłączona dla Twojej grupy.” — także
   dla listy (zamiast pustej listy), żeby klient odróżnił wyłączenie od braku danych.
   Aplikacja pielgrzyma i tak nie wywołuje tych endpointów, bo ukrywa zakładki (ADR-0093 pkt 6).
5. **Testy.** `tests/integration/group-feature-flags-api.test.mjs` (w CI): pielgrzym i opiekun grupy
   z wyłączoną funkcją dostają odmowę dla każdej funkcji z tabeli, pielgrzym grupy bez flag
   i admin pielgrzymki — bez zmian. Mapowanie ścieżek i tematów: test jednostkowy
   `apps/api/tests/group-features.test.mjs`.

## Konsekwencje

### Pozytywne

- Reguły kolekcji zostają czytelne; `dump-rules`, `expected-schema.json` i ERD bez zmian.
- Jedno miejsce z mapowaniem funkcja → kolekcje/trasy; nowa funkcja z API = wpis w mapowaniu.
- Blokada obejmuje REST, batch, pliki, trasy własne i realtime.

### Negatywne / koszty

- Hook dokłada do każdego żądania pielgrzyma/opiekuna do tych kolekcji dwa odczyty (zapis
  w `participants`, rekord grupy), a w realtime — na każde zdarzenie kolekcji funkcji i klienta.
  Przy skali pielgrzymki (setki osób) to akceptowalne; przy problemach — cache w pamięci VM.
- Reguły kolekcji nie mówią już całej prawdy o dostępie: przegląd reguł musi uwzględniać ten hook
  (nota w `docs/architecture/reguly-dostepu.md`).
- `expand` relacji wskazującej kolekcję wyłączonej funkcji z kolekcji spoza tabeli nie jest
  blokowany. Dziś żadna kolekcja rdzeniowa nie ma takiej relacji.
- Pielgrzym zapisany na kilka pielgrzymek podlega flagom grupy z `assigned_pilgrimage` — tej samej,
  której dane widzi zgodnie z regułami kolekcji.

### Neutralne

- Opiekun grupy z wyłączoną funkcją też traci do niej dostęp w API — zgodnie z aplikacją, która
  ukrywa mu zakładkę. Organizator wyłączający czat wyłącza go dla całej grupy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Warunek w regułach każdej kolekcji (`@collection.participants…disabled_features`) | Brak `NOT EXISTS` w filtrach; ryzyko błędnej semantyki pól wielowartościowych; ~20 długich reguł do przepisania migracją; nie obejmuje tras własnych |
| Lista zwraca pustą odpowiedź zamiast `403` | Klient nie odróżnia wyłączenia od braku danych; spójny `403` jest prostszy do testowania |
| Flagi wszystkich grup użytkownika (suma) | Zapis z poprzedniej pielgrzymki blokowałby funkcję w bieżącej; reguły i tak zawężają dane do `assigned_pilgrimage` |
