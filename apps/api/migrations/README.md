# Migracje PocketBase — zasady (D-14)

Schema bazy jest odtwarzalna wyłącznie z plików `apps/api/migrations/*.js`
(ADR-0002 pkt 3). Kolejność stosowania wynika z nazwy pliku
(`migrate up` idzie alfabetycznie — prefiks znacznika czasu).

## Zasady pisania migracji

1. **Jedna migracja = jedna zmiana.** Nie łączysz dodania kolekcji,
   zmiany reguł i backfillu w jednym pliku.
2. **Trzy wydania na usunięcie:** najpierw dodaj pole, w kolejnym wydaniu
   je wypełnij (backfill), a usuwaj stare pole dopiero w trzecim wydaniu.
   Migracja usuwająca kolumnę jest nieodwracalna przy rollbacku obrazu —
   wymaga zgody człowieka (AGENTS.md §13 pkt 2).
3. **Nie zmieniaj nazwy kolekcji w tej samej migracji, w której dodajesz pola.**
   Najpierw rename (z aliasem/kompatybilnością), potem modyfikacje pól.
4. **Każda migracja ma test na czystej bazie** (E6/T-07): `up` i ponowny `up`
   (idempotencja) oraz `down` w teście niszczącym środowisko testowe.
5. **Zakaz edycji przez panel `/_/`** — nawet „na chwilę". Ręczna zmiana
   w panelu jest niewidoczna do następnego wdrożenia i rozjeżdża się
   z migracjami. Każda ręczna zmiana to incydent procesu (ADR-0011 § 7).
6. **Backfill partiami.** SQLite ma jednego zapisującego (ADR-0002) —
   wypełnianie nowego pola na istniejących rekordach rób w pętlach
   z logowaniem postępu, nie jednym wielkim zapisem.
7. **Brak danych osobowych w migracjach** — ani realnych adresów, ani odniesień
   do konkretnych uczestników (ADR-0010 pkt 1). Dane testowe to wyłącznie
   fikstury z domeny `example.com`.
8. Funkcje `up`/`down` mają być symetryczne, bez operacji niszczących dane
   w `up`. Błąd migracji zatrzymuje start kontenera (entrypoint kończy się
   kodem różnym od 0 — aplikacja nie startuje na niespójnym schemacie).

## Weryfikacja po wdrożeniu

- W logach kontenera znajdź linię `[entrypoint] migracje: plików w obrazie: N`
  i porównaj `N` z liczbą plików w `apps/api/migrations/` — rozjazd oznacza
  problem z obrazem (stary obraz albo brak COPY migracji).
- Ponowny start kontenera na aktualnej bazie wypisuje `No new migrations to
apply.`; to dowód idempotencji. PocketBase 0.40.5 nie ma podkomendy
  `history` (jest tylko `history-sync` do czyszczenia wpisów po usuniętym
  pliku) - stan odczytujemy z logu entrypointu.
- Kompatybilność wstecz przed mergem: `node scripts/check-migration-compat.mjs`
  (kod 1 przy naruszeniu). Z `--base <ref>` sprawdza migracje z podanej rewizji.

## Powiązane

- Procedura operacyjna: `docs/architecture/operacje.md`
- Decyzje: ADR-0002 (PocketBase, schema z migracji), ADR-0009 (migracje przy starcie),
  ADR-0011 (ustalenia 0.40.5, zakaz panelu)
