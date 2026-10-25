# Panel organizatora (`@ordynariat/admin`)

Osobna aplikacja SPA pod ścieżką `/admin/` (ADR-0007). Pielgrzym nie pobiera
kodu panelu, a panel nie importuje niczego z `apps/web`.

## Uruchomienie

```bash
npm run dev:admin
```

- adres deweloperski: <http://localhost:5174/admin/>
- produkcyjnie: za Caddy pod `/admin/` (`infra/caddy`)
- `base` pochodzi z `VITE_BASE_PATH` (domyślnie `/admin/`); zmiana po wdrożeniu
  wymaga przebudowy obrazu, nie ustawiaj jej w runtime.

## Konfiguracja

Skopiuj `apps/admin/.env.example` do `apps/admin/.env` i uzupełnij:

- `VITE_BASE_PATH` - prefiks aplikacji (musi kończyć się `/`),
- `VITE_PB_URL` - adres API PocketBase,
- `VITE_APP_ENV` - `development` / `staging` / `production`.

## Bezpieczeństwo

Panel **nie jest ukryty przed pielgrzymem** jako mechanizm bezpieczeństwa.
Sam brak linku niczego nie chroni: router sprawdza sesję i rolę `admin`
w globalnym guardzie, a API odrzuca nieuprawnione żądania niezależnie od
frontendu (obrona w głąb, ADR-0007 pkt 6). Rolę `admin` nadaje się ręcznie
w kolekcji `users`.

## Struktura

- `src/router` - tabela tras i guard roli/kontekstu,
- `src/stores` - sesja panelu, kontekst pielgrzymki, wybór w `localStorage`,
- `src/views` - widoki tras (moduły z Z-12 są na razie placeholderami),
- `src/features/context` - pasek kontekstu i baner braku wyboru pielgrzymki.

Bramka jakości: `npm run lint`, `npm run typecheck`, `npm run test`,
`npm run build` (z katalogu głównego repo).
