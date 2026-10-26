# Reguły dostępu

Tabela odwzorowuje reguły z migracji
[`1751000400_access_rules.js`](../../apps/api/migrations/1751000400_access_rules.js)
i [`1751000500_admin_panel.js`](../../apps/api/migrations/1751000500_admin_panel.js).
Testy: [`tests/integration/access-rules.test.mjs`](../../tests/integration/access-rules.test.mjs).

Skróty:

- **anon** — brak tokenu (`@request.auth.id = ""`).
- **user** — zalogowany użytkownik roli `user`.
- **admin** — zalogowany użytkownik roli `admin` (`@request.auth.role = "admin"`).
- **właściciel** — `user = @request.auth.id`.

## Macierz kolekcji

| Kolekcja | anon | user | admin | Warunek / uwagi | Plik |
| --- | --- | --- | --- | --- | --- |
| `users` | brak | własny rekord | własny + lista wszystkich | `id = @request.auth.id`; lista dla admina od E3 | `1751000000_users.js`, `1751000500_admin_panel.js` |
| `pilgrimages` | tylko `published` | tylko `published` | wszystkie | `status = "published"`; zapis tylko admin | `1751000400_access_rules.js` |
| `groups` | tylko pielgrzymki `published` | tylko pielgrzymki `published` | wszystkie | `pilgrimage.status = "published"`; zapis tylko admin | `1751000400_access_rules.js` |
| `participants` | może utworzyć zgłoszenie bez konta | tylko własny rekord | wszystkie | odczyt `user = @request.auth.id`; create anon wymaga `pilgrimage.status = "published"` i `enrollment_open = true`; update właściciela o statusie ≠ `cancelled` | `1751000400_access_rules.js` |
| `songs` | tylko `published` | tylko `published` | wszystkie | `pilgrimage.status = "published" && is_published = true`; zapis tylko admin | `1751000400_access_rules.js` |
| `prayers` | tylko `published` | tylko `published` | wszystkie | jak `songs` | `1751000400_access_rules.js` |
| `plan_days` | tylko `published` | tylko `published` | wszystkie | `pilgrimage.status = "published" && is_published = true` | `1751000400_access_rules.js` |
| `events` | tylko `published` | tylko `published` | wszystkie | `pilgrimage.status = "published" && day.is_published = true` | `1751000400_access_rules.js` |
| `map_points` | tylko `published` | tylko `published` | wszystkie | `pilgrimage.status = "published" && is_published = true` | `1751000400_access_rules.js` |
| `user_points` | brak | tylko własne | wszystkie | `user = @request.auth.id` | `1751000400_access_rules.js` |
| `favorites` | brak | tylko własne | wszystkie | `user = @request.auth.id` | `1751000400_access_rules.js` |
| `push_subscriptions` | brak | tylko własne | wszystkie | `user = @request.auth.id` | `1751000400_access_rules.js` |
| `access_logs` | brak | brak | odczyt | create/update/delete tylko po stronie serwera (`null`); zapis z klienta → 403 | `1751000400_access_rules.js` |
| `email_messages` | brak | brak | odczyt i kasowanie | create/update po stronie serwera; kolejka wiadomości | `1751000400_access_rules.js` |

## Czego reguły nie mówią

- **Admin widzi wszystkie pielgrzymki.** To świadoma decyzja z komentarza migracji:
  panel organizatora ma kontekst wybranej pielgrzymki, ale baza nie ogranicza
  admina do jednej pielgrzymki. Zamknięcie tej luki wymaga nowego ADR.
- **Reguły nie zastępują hooków.** Walidacja pól, limity OTP, log dostępu i
  kaskadowe usuwanie są w `apps/api/hooks/*.pb.js` — testy tych zachowań są
  w `tests/integration/*.test.mjs`.
- **Anonimowe zgłoszenie** jest możliwe wyłącznie dla opublikowanej pielgrzymki
  z otwartym zapisem; po zapisie rekord nie jest publicznie czytelny.

## Testy reguł

Każda kolekcja z danymi osobowymi ma przypadek pozytywny i negatywny:

- `participants` — właściciel widzi tylko siebie; cudzy rekord → 403/404; admin
  widzi obie pielgrzymki; anonim widzi zero rekordów.
- `access_logs` — użytkownik nie odczyta i nie zapisze; admin odczyta.
- `users` — użytkownik widzi tylko siebie; próba eskalacji roli kończy się 403.
- treści — wersje `is_published = false` i pielgrzymki `draft` są niewidoczne dla
  `user`, widoczne dla `admin`.

Negatywne asercje sprawdzają **treść** odpowiedzi, nie tylko kod statusu
(ADR-0006 pkt 2).
