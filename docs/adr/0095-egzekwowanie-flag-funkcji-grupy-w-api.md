# ADR-0095: Egzekwowanie flag funkcji grupy w API (hooki zamiast reguł kolekcji)

- **Status:** Proponowany
- **Data:** 2026-12-15
- **Decydenci:** agent (ścieżka B fali 3), do akceptacji właściciela w PR
- **Dotyczy:** #529, [ADR-0093](0093-flagi-funkcji-per-grupa.md) pkt 6, [ADR-0041](0041-opiekun-grupy-jako-relacja.md), [ADR-0042](0042-rola-opiekuna-grupy.md), `apps/api/hooks/groupFeatures.pb.js`, `apps/api/hooks/lib/groupFeatures.js`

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

Przyjmujemy egzekwowanie flag w hookach JSVM (`groupFeatures.pb.js` + `lib/groupFeatures.js`),
bez zmian reguł kolekcji i bez migracji.

1. **Kogo dotyczy.** Konto z kolekcji `users`:
   - rola `user` (pielgrzym): grupa z `participants` dla `user = auth.id`,
     `pilgrimage = auth.assigned_pilgrimage`, `status != "cancelled"`;
   - rola `opiekun`: `users.guardian_group` (tak jak w aplikacji, `stores/groupFeatures.ts`).

   To odpowiada regułom kolekcji opartym na `assigned_pilgrimage`, ale nie wszystkim regułom czatu.
   Czat dopuszcza też udział przez `participants` z dowolnej pielgrzymki oraz rozmowy prywatne przez
   `dm_participants`, podczas gdy flaga zawsze pochodzi z grupy przy `assigned_pilgrimage`. Konto
   `demo_all_pilgrimages` bez `assigned_pilgrimage` nie ma wyznaczonej grupy i nie podlega flagom.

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
   | `asystent` | — | `/api/ordynariat/assistant/*`, `/api/ordynariat/ai/cloudflare/chat`, `/status`* |
   | `msza` | — | `/api/ordynariat/ai/cloudflare/transcribe`*, `/status`* |
   | `tlumacz` | — | `/api/ordynariat/ai/cloudflare/ocr`, `/api/ordynariat/ai/cloudflare/transcribe`*, `/status`* |

   \* `/status` jest skrótem `/api/ordynariat/ai/cloudflare/status`, a `transcribe` to
   `/api/ordynariat/ai/cloudflare/transcribe` (korzystają z niej msza i tryb rozmowy tłumacza).
   Trasa wspólna jest blokowana dopiero, gdy wyłączono **wszystkie** funkcje, które z niej
   korzystają. Dlatego wyłączenie samego `asystent` nie przerywa transkrypcji mszy ani OCR tłumacza,
   wyłączenie samej `msza` nie blokuje transkrypcji tłumacza, a `status` działa, póki działa choć
   jedna z tych trzech funkcji. Panel admina (`/api/ordynariat/admin/*`) nie jest objęty.
3. **Punkty kontroli.** Dla kolekcji z tabeli (jawna lista `FEATURE_COLLECTIONS`, zgodność
   z migracjami pilnuje test): `onRecordsListRequest`, `onRecordViewRequest`,
   `onRecordCreateRequest`, `onRecordUpdateRequest`, `onRecordDeleteRequest` (obejmują też
   `/api/batch`) oraz `onFileDownloadRequest`. Przy pobieraniu pliku z `?token=`, które nie ustawia
   `e.auth`, strażnik wyznacza konto przez `$app.findAuthRecordByToken(token, 'file')`; błędny lub
   wygasły token pozostawia żądanie anonimowe do dalszej obsługi przez PocketBase. Trasy własne:
   sprawdzenie na początku każdego handlera `routerAdd` pod prefiksem z tabeli (test jednostkowy
   wykrywa trasę bez sprawdzenia).
   Globalnego middleware JS (`routerUse`) nie używamy: obejmowałby każde żądanie i zmieniał
   przydział maszyn JSVM, co psuło testowy mailbox OTP. Realtime: `onRealtimeSubscribeRequest`
   odrzuca subskrypcję tematu kolekcji wyłączonej funkcji. `onRecordEnrich` (te same kolekcje)
   ukrywa wszystkie pola poza `id` rekordu wyłączonej funkcji, gdy trafia on do odpowiedzi inną
   drogą: `expand` z kolekcji rdzeniowej (np. `pilgrimages?expand=drive_links_via_pilgrimage`)
   albo zdarzenie realtime.
4. **Odpowiedź.** `403` z komunikatem „Ta funkcja jest wyłączona dla Twojej grupy.” — także
   dla listy (zamiast pustej listy), żeby klient odróżnił wyłączenie od braku danych.
   Aplikacja pielgrzyma i tak nie wywołuje tych endpointów, bo ukrywa zakładki (ADR-0093 pkt 6).
5. **Testy.** `tests/integration/group-feature-flags-api.test.mjs` (w CI): pielgrzym i opiekun grupy
   z wyłączoną funkcją dostają odmowę dla każdej funkcji z tabeli, pielgrzym grupy bez flag
   i admin pielgrzymki — bez zmian. Osobno sprawdzane jest pobieranie dokumentu i załącznika czatu
   przez `?token=` bez nagłówka `Authorization`: przy wyłączonej funkcji `403`, po włączeniu `200`.
   Mapowanie ścieżek (w tym reguła wszystkich wyłączonych funkcji dla trasy wspólnej) i tematów:
   test jednostkowy `apps/api/tests/group-features.test.mjs`.

## Konsekwencje

### Pozytywne

- Reguły kolekcji zostają czytelne; `dump-rules`, `expected-schema.json` i ERD bez zmian.
- Jedno miejsce z mapowaniem funkcja → kolekcje/trasy; nowa funkcja z API = wpis w mapowaniu.
- Blokada obejmuje REST, batch, pliki, `expand`, trasy własne i subskrypcje realtime.

### Negatywne / koszty

- Hook dokłada do żądania pielgrzyma/opiekuna do tych kolekcji dwa odczyty (zapis w `participants`,
  rekord grupy). Przy skali pielgrzymki (setki osób) to akceptowalne.
- Subskrypcja realtime założona przed wyłączeniem funkcji trwa do ponownego połączenia klienta;
  zdarzenia przychodzą z rekordem bez pól (`onRecordEnrich`), więc ujawniają tylko, że coś się zmieniło.
- `onRecordEnrich` wyznacza flagi dla każdego rekordu w odpowiedzi (lista 50 wiadomości = 50 odczytów
  zapisu i grupy). Cache w `requestInfo` odrzucono: dla `expand` PocketBase przekazuje strukturę Go,
  której nie można dopisać pola z JS, a błąd zapisu cicho wracał jako „wszystko włączone". Globalny
  cache z TTL byłby z kolei nieświeży zaraz po zmianie flag przez organizatora.
- Nowa trasa własna czatu lub asystenta musi zacząć się od sprawdzenia flagi (pilnuje test).
- Reguły kolekcji nie mówią już całej prawdy o dostępie: przegląd reguł musi uwzględniać ten hook
  (nota w `docs/architecture/reguly-dostepu.md`).
- Pielgrzym zapisany na kilka pielgrzymek podlega flagom grupy z `assigned_pilgrimage`. Dla czatu
  nie jest to pełne odwzorowanie reguł dostępu (inne pielgrzymki i `dm_participants`), a konto
  `demo_all_pilgrimages` bez przypisanej pielgrzymki pozostaje poza flagami — ograniczenia opisane w pkt 2.1.

### Neutralne

- Opiekun grupy z wyłączoną funkcją też traci do niej dostęp w API — zgodnie z aplikacją, która
  ukrywa mu zakładkę. Organizator wyłączający czat wyłącza go dla całej grupy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Warunek w regułach każdej kolekcji (`@collection.participants…disabled_features`) | Brak `NOT EXISTS` w filtrach; ryzyko błędnej semantyki pól wielowartościowych; ~20 długich reguł do przepisania migracją; nie obejmuje tras własnych |
| Lista zwraca pustą odpowiedź zamiast `403` | Klient nie odróżnia wyłączenia od braku danych; spójny `403` jest prostszy do testowania |
| Flagi wszystkich grup użytkownika (suma) | Zapis z poprzedniej pielgrzymki blokowałby funkcję w bieżącej; reguły i tak zawężają dane do `assigned_pilgrimage` |
