## Zakres

**Tytuł:** `feat(admin): panel grup pielgrzymki (CRUD)`
**Etykiety:** `admin`, `feature`, `Z-12`
**Zakres:** lista grup aktywnej pielgrzymki, dodawanie/edycja/usuwanie
(`name`, `leader_name`, `leader_phone`, `color`, `capacity`, `sort_order`),
walidacja unikalnej nazwy w pielgrzymce, `ListSkeleton` i `EmptyState`.
**Kryteria:** operacje przez `repos.groups.create/update/remove`; po zapisie odświeżenie
listy; testy helperów; brak danych osobowych w logach.

---

Część pakietu Z-12 (panel organizatora).