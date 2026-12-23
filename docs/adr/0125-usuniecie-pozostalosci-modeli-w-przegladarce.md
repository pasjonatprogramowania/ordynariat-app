# ADR-0125: Usunięcie pozostałości po modelach w przeglądarce

- **Status:** Proponowany
- **Data:** 2026-12-23
- **Decydenci:** agent (propozycja, do akceptacji właściciela w PR)
- **Dotyczy:** issue #765, epik #583, `apps/api/hooks/cloudflareAi.pb.js`, `packages/api-client`, `apps/admin`, `infra/models/manifest.txt`, `scripts/csp.mjs`
- **Zastępuje:** [ADR-0080](0080-cloudflare-workers-ai-provider.md); w części dotyczącej aplikacji pielgrzyma [ADR-0082](0082-lustro-modeli-i-wybor-zrodla.md) i [ADR-0098](0098-lustro-modeli-r2-i-fallback-workers-ai.md)

## Kontekst

[ADR-0105](0105-transmisja-tlumaczenia-mszy.md) przeniósł tłumaczenie mszy do aplikacji nadawcy i usunął asystenta oraz tłumacz
dokumentów z aplikacji pielgrzyma. Została infrastruktura, z której nikt nie korzysta: pośrednik Cloudflare Workers AI
w API, karta jego ustawień w panelu, Worker brzegowy, adres zewnętrznego lustra w obrazie i CSP aplikacji pielgrzyma oraz
około 4 GB modeli przeglądarkowych dociąganych na serwer. Każdy z tych elementów zajmuje miejsce albo jest dodatkowym
wejściem do serwera, które trzeba utrzymywać i zabezpieczać.

## Decyzja

Przyjmujemy usunięcie wszystkiego, czego nie używa ani aplikacja pielgrzyma, ani panel, ani aplikacja nadawcy:

1. **API:** znika pośrednik Cloudflare Workers AI razem z adresami `/api/ordynariat/ai/cloudflare/*`
   i `/api/ordynariat/admin/cloudflare-ai*`.
2. **Panel i pakiety:** znika karta ustawień dostawcy, repozytorium `cloudflareAi` i schematy w `packages/shared`.
3. **Worker brzegowy** `infra/cloudflare/ai-proxy` znika z repozytorium.
4. **Aplikacja pielgrzyma:** znika zmienna `VITE_MODEL_MIRROR_URL`, a CSP nie dopuszcza już adresów, z których
   aplikacja pobierała modele, ani wątków z `blob:`. Serwer nie pozwala też stronie na mikrofon, bo słucha go tylko
   aplikacja nadawcy.
5. **Usługa `models` zostaje**, bo może być lustrem modeli aplikacji nadawcy (`BROADCASTER_MODEL_MIRROR_URL`, ADR-0106). Jej manifest zawiera
   tylko cztery pliki nadawcy. R2 pozostaje drugim możliwym adresem lustra.
6. **Dane w bazie zostają nietknięte.** Kolekcja `ai_provider_settings` jest niedostępna przez API i nic jej nie czyta.
   Jej usunięcie jest nieodwracalne, więc wymaga osobnej zgody właściciela i osobnej migracji.

Workers AI jako usługa tłumaczenia w aplikacji nadawcy (ADR-0110) działa bez zmian: łączy się z Cloudflare
bezpośrednio, własnym kluczem z magazynu systemu.

## Konsekwencje

### Pozytywne

- Mniej kodu i adresów do zabezpieczenia oraz ostrzejsze CSP.
- Nowy serwer pobiera około 3,3 GB modeli zamiast około 7,4 GB.

### Negatywne / koszty

- Powrót do modeli w przeglądarce wymaga nowego ADR i odtworzenia kodu z historii.
- Usługa nie kasuje plików, które już leżą na serwerze w `infra/models/data`. Administrator może usunąć stare katalogi ręcznie.

### Neutralne

- Zapisany token Cloudflare zostaje zaszyfrowany w bazie, dopóki właściciel nie zgodzi się na usunięcie kolekcji.
  Nieużywany token warto od razu unieważnić w panelu Cloudflare.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Usunięcie usługi `models` i samo R2 | R2 nie jest jeszcze założone (#466), a nadawca straciłby własne lustro |
| Usunięcie kolekcji w tym samym PR | Nieodwracalna utrata danych bez zgody właściciela |
| Pozostawienie pośrednika „na przyszłość” | Nieużywane wejście do serwera, które może generować koszt |

## Powiązane

- Issues: #765, #583, #466
- Dokumentacja: `docs/architecture/operacje.md`, `docs/architecture/sekrety.md`, `infra/models/README.md`
