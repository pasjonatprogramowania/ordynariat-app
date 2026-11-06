# PR-01 — Zapis na pielgrzymkę nieosiągalny i nie działa dla zalogowanego

- **Severity:** BLOCKER
- **Priorytet:** P0
- **Warstwa:** web, api-client, api
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `api`, `bug`, `P0`

## Problem

- Brak CTA/linku do trasy `zapis`; użytkownik musi znać URL `/zapis`.
- Gość nie zna aktywnej pielgrzymki (reguła listy wymaga przypisania), więc
  widzi „Zapisy zamknięte”.
- Zalogowany zapis kończy się 403, bo `toRawParticipant()`/`create()` nie
  wysyłają `user`; reguła create wymaga `user = @request.auth.id`.
- Rekord bez `user` nigdy nie trafia do „Moje konto” (`getMine` filtruje po
  `user`).

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/router/index.ts:38` | trasa `zapis`, brak linków |
| `apps/web/src/views/SignupView.vue:40,142-144` | użycie `pilgrimage.active` |
| `packages/api-client/src/repositories.ts:683-704` | create bez `user` |
| `packages/shared/src/mappers/index.ts:289-306` | mapper bez `user` |
| `apps/api/migrations/1751001700_pilgrimage_scope.js:143` | reguła create |

**Pewność:** potwierdzone (kod + live GET pustej listy).

## Zakres

- [ ] Dodać widoczne CTA „Zapisz się” w menu/koncie/planie.
- [ ] Dla gościa umożliwić wybór pielgrzymki (publiczny endpoint/listа
      publikowanych) albo link z parametrem pielgrzymki.
- [ ] Wysyłać `user` przy zapisie zalogowanego; dla anonimowego zostawić
      obecny flow.
- [ ] Po zapisie pokazać rekord w „Moim koncie” i status.
- [ ] Dodać test E2E: zalogowany → zapis → widać w koncie; gość → zapis.
- [ ] Obsłużyć błąd 403/409 czytelnym komunikatem.

## Kryteria akceptacji

- [ ] Nowy pielgrzym znajduje zapis bez znajomości URL.
- [ ] Zalogowany zapis przechodzi i jest powiązany z kontem.
- [ ] Gość może zapisać się na otwartą pielgrzymkę.
- [ ] Testy E2E/integracyjne.
