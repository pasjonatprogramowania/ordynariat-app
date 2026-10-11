# E3 — Panel administratora

- **Cel epiku:** dostarczyć aplikację `apps/admin` pod ścieżką `/admin/` (Vue 3.5 + Vuetify 4, `VDataTableServer`) do zarządzania wieloma pielgrzymkami: uczestnikami, grupami, treściami i uprawnieniami.
- **Wartość dla użytkownika:** organizator pielgrzymki obsługuje listę uczestników, grupy i treści z jednego panelu, widząc przez cały czas, na której pielgrzymce pracuje — bez arkusza kalkulacyjnego i bez ryzyka edycji cudzych danych.
- **Zależne epiki:** wymaga E1 (kolekcje, migracje, reguły dostępu, hooki — m.in. log dostępu i zgody), E2 (korzysta z `packages/shared`, `packages/api-client`, `packages/ui` oraz z komponentów logowania). E6 testuje ten epik (T-10 scenariusz panelu), E8 realizuje tu obsługę RODO, E9 dokumentuje przewodnik organizatora.
- **Definicja ukończenia epiku (DoD):**
  - [ ] Panel działa pod `http://localhost:5174/admin/` i `http://localhost:8080/admin/`; odświeżenie dowolnej trasy panelu zwraca aplikację, nie 404 (fallback z D-04).
  - [ ] Wejście na `/admin/pielgrzymki` bez roli `admin` kończy się przekierowaniem na `/admin/logowanie`, a API odrzuca żądania nieuprawnione (obrona w głąb, ADR-0007 pkt 6).
  - [ ] Lista uczestników obsługuje paginację, sortowanie i filtrowanie po stronie serwera (`VDataTableServer`) i nie pobiera całej kolekcji do przeglądarki.
  - [ ] Każdy ekran panelu pokazuje nazwę aktywnej pielgrzymki; zmiana kontekstu jest zapamiętana i widoczna w nagłówku.
  - [ ] Eksport listy uczestników i wejście na listę są zapisane w kolekcji `access_logs` (ADR-0010 pkt 6).

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| E3-01 | Szkielet `apps/admin` pod `/admin/`, motyw i layout panelu | F-01, F-05 | L | `apps/admin/vite.config.ts`, `apps/admin/src/app/router/index.ts` |
| E3-02 | Guard roli `admin` i logowanie w panelu | E3-01, F-08 | M | `apps/admin/src/app/router/guards.ts`, `packages/ui/src/components/OtpCodeInput.vue` |
| E3-03 | Przełącznik kontekstu pielgrzymki z zawsze widocznym wskaźnikiem | E3-01, F-09 | M | `apps/admin/src/features/context/**` |
| E3-04 | Tabela uczestników (`VDataTableServer`: paginacja, sort, filtr server-side) | E3-02, E3-03, F-04 | L | `apps/admin/src/features/participants/views/ParticipantsListView.vue` |
| E3-05 | Widok i edycja rekordu uczestnika (dialog + trasa) | E3-04 | M | `apps/admin/src/features/participants/**` |
| E3-06 | CRUD pielgrzymek | E3-02, E3-03 | M | `apps/admin/src/features/pilgrimages/**` |
| E3-07 | CRUD grup i przypisanie uczestników do grup | E3-06, E3-04 | M | `apps/admin/src/features/groups/**` |
| E3-08 | CRUD treści: pieśni i modlitwy | E3-03, F-15 | M | `apps/admin/src/features/content/songs/**`, `apps/admin/src/features/content/prayers/**` |
| E3-09 | CRUD planu: dni, wydarzenia, typ wydarzenia | E3-03, F-13 | M | `apps/admin/src/features/content/plan/**` |
| E3-10 | CRUD punktów mapy | E3-03, F-17 | M | `apps/admin/src/features/content/mapPoints/**` |
| E3-11 | Zarządzanie użytkownikami i nadawanie roli `admin` | E3-02 | M | `apps/admin/src/features/users/**` |
| E3-12 | Log dostępu do listy uczestników i ekran statusu systemu | E3-04 | M | `apps/admin/src/features/accessLog/**`, `apps/admin/src/features/status/**` |
| E3-13 | Eksport listy uczestników (CSV) z uprawnieniami i logowaniem | E3-04, E3-12 | M | `apps/admin/src/features/participants/export/**` |
| E3-14 | Obsługa zgód RODO i żądań usunięcia danych z panelu | E3-05, F-10 | L | `apps/admin/src/features/gdpr/**` |

---

## E3-01 — Szkielet `apps/admin` pod `/admin/`, motyw i layout panelu

**Cel:** powstaje workspace `@ordynariat/admin` z własnym `base` równym `/admin/`, osobnym layoutem (gęsty pasek narzędzi, brak dolnej nawigacji mobilnej), wspólnym motywem z `packages/ui` i pełną tabelą tras panelu.

**Kontekst:** `docs/recon/02-stitch-design-spec.md` §6.2 stwierdza wprost: mockupy Stitch nie zawierają ani jednego ekranu tabeli, CRUD, edycji inline ani filtra — panel projektujemy od zera. ADR-0007 pkt 2 i 4 wymagają osobnej aplikacji pod `/admin/`, bo pielgrzym nie może pobierać kodu panelu (dziś `apps/admin/src/features/` to pusty katalog z `.gitkeep`). ADR-0004 pkt 3 wskazuje `VDataTableServer` jako bazę panelu. Ręczne wpisanie `base` jest krytyczne: pomyłka w `base` to najczęstsze źródło błędów z assetami (ADR-0007, konsekwencje negatywne) — dlatego w tym zadaniu jest test na ścieżki assetów.

**Zależy od:** F-01, F-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/package.json` | `@ordynariat/admin`, skrypty `dev` (port 5174), `build`, `test`, `typecheck` |
| utwórz | `apps/admin/vite.config.ts` | `base: process.env.VITE_BASE_PATH ?? '/admin/'`, Vuetify z `configFile` motywu z `packages/ui` |
| utwórz | `apps/admin/tsconfig.json`, `apps/admin/index.html` | TS strict, aliasy, `lang="pl"`, tytuł „Panel organizatora” |
| utwórz | `apps/admin/src/main.ts` | Pinia, router, i18n, Vuetify, motyw `ordynariatLight`/`ordynariatDark` |
| utwórz | `apps/admin/src/app/router/index.ts` i `routes.ts` | `createWebHistory(import.meta.env.BASE_URL)` + tabela tras panelu |
| utwórz | `apps/admin/src/app/layout/AdminShell.vue` | `v-app-bar` z nazwą pielgrzymki, `v-navigation-drawer` z sekcjami, `v-main` |
| utwórz | `apps/admin/src/features/**/index.ts` | szkielety features: `participants`, `pilgrimages`, `groups`, `content`, `users`, `accessLog`, `status`, `gdpr`, `auth` |
| utwórz | `apps/admin/.env.example` | `VITE_BASE_PATH=/admin/`, `VITE_PB_URL=http://localhost:8090` |
| zmień | `.env.example` (root) | sekcja admin: `VITE_BASE_PATH=/admin/` |

**Jak to zrobić (kroki):**
1. Utwórz `apps/admin/package.json` z nazwą `@ordynariat/admin` i skryptem `dev`: `vite --port 5174`; dodaj zależności workspace `@ordynariat/shared`, `@ordynariat/ui`, `@ordynariat/api-client`.
2. W `vite.config.ts` ustaw `base` na `/admin/` (wartość z `VITE_BASE_PATH`) i ten sam plugin Vuetify co w `apps/web`, ze `styles.configFile` wskazującym `packages/ui/src/styles/settings.scss` (radius 0 z F-05).
3. Zdefiniuj trasy panelu dokładnie według tabeli poniżej; każdy widok ładowany leniwie.
4. `AdminShell.vue`: `v-app-bar` (nazwa pielgrzymki + przycisk przełącznika z E3-03 + menu użytkownika), `v-navigation-drawer` z sekcjami: Pielgrzymki, Uczestnicy, Grupy, Treści (Pieśni, Modlitwy, Plan, Punkty), Użytkownicy, RODO (Zgody), Log dostępu, Status. Sekcje zależne od kontekstu pielgrzymki są nieaktywne, gdy kontekst nie jest wybrany (z podpowiedzią `admin.context.required`).
5. Panel jest desktop-first (tabela wymaga szerokości), ale musi działać na tablecie 768 px: przy mniejszej szerokości pasek boczny jest tymczasowy (`temporary`), tabele przewijają się poziomo wewnątrz kontenera.
6. Ustaw `document.title` per trasa tak jak w F-02 (wspólny wzorzec `meta.titleKey`).
7. Dodaj `apps/admin/README.md` z informacją o `base`, porcie i tym, że panel NIE jest ukryty przed pielgrzymem jako mechanizm bezpieczeństwa (ADR-0007 pkt 6).

**Kontrakt / interfejsy:**
| Ścieżka (z `base` `/admin/`) | Nazwa trasy | Widok | `meta` |
| --- | --- | --- | --- |
| `/admin/logowanie` | `admin-login` | `AdminLoginView` | `guestOnly` |
| `/admin` | `admin-home` | redirect → `/admin/pielgrzymki` | — |
| `/admin/pielgrzymki` | `admin-pilgrimages` | `PilgrimagesListView` | `requiresAdmin` |
| `/admin/pielgrzymki/:id` | `admin-pilgrimage` | `PilgrimageDetailView` | `requiresAdmin` |
| `/admin/pielgrzymki/:id/uczestnicy` | `admin-participants` | `ParticipantsListView` | `requiresAdmin, requiresAdminContext` |
| `/admin/uczestnicy/:id` | `admin-participant` | `ParticipantDetailView` | `requiresAdmin, requiresAdminContext` |
| `/admin/grupy` | `admin-groups` | `GroupsView` | `requiresAdmin, requiresAdminContext` |
| `/admin/piesni` | `admin-songs` | `SongsView` | `requiresAdmin, requiresAdminContext` |
| `/admin/modlitwy` | `admin-prayers` | `PrayersView` | `requiresAdmin, requiresAdminContext` |
| `/admin/plan` | `admin-plan` | `PlanAdminView` | `requiresAdmin, requiresAdminContext` |
| `/admin/punkty` | `admin-map-points` | `MapPointsView` | `requiresAdmin, requiresAdminContext` |
| `/admin/uzytkownicy` | `admin-users` | `UsersView` | `requiresAdmin` |
| `/admin/zgody` | `admin-consents` | `ConsentsView` | `requiresAdmin, requiresAdminContext` |
| `/admin/log-dostepu` | `admin-access-log` | `AccessLogView` | `requiresAdmin` |
| `/admin/statystyki` | `admin-statistics` | `SystemStatusView` | `requiresAdmin` |
| `/admin/:pathMatch(.*)*` | `admin-not-found` | `AdminNotFoundView` | — |

- Trasy spoza listy w ADR-0007 pkt 7 (`grupy`, `zgody`, `log-dostepu`, `statystyki`, `logowanie`, widok pojedynczego uczestnika) są rozwinięciem tej samej aplikacji w ramach jej `base`; rozjazd list tras odnotuj w N-08.
- Nazwy workspace i porty: `@ordynariat/admin`, dev `5174`, produkcja pod `/admin/` za Caddy (D-04).
- `data-testid`: `admin-shell`, `admin-nav-<sekcja>`, `admin-context-label`.

**Testy (obowiązkowe):**
- `apps/admin/src/app/__tests__/base.spec.ts`: `import.meta.env.BASE_URL` ma wartość `/admin/`, a `index.html` w `dist` odwołuje się do `/admin/assets/...` (asercja na wygenerowanym pliku w teście build-time lub w Playwright — patrz T-10).
- `apps/admin/src/app/router/__tests__/routes.spec.ts`: każda trasa ma `meta.titleKey` obecny w `pl.json`; wszystkie widoki są funkcjami (lazy).
- Test negatywny: nieznana trasa `/admin/nie-ma-takiej` → `admin-not-found`, brak przekierowania na `/admin`.
- Komenda: `npm run build -w @ordynariat/admin`, `npm run test -w @ordynariat/admin -- base routes`.

**Kryteria akceptacji:**
- [ ] `apps/admin/dist/index.html` zawiera wyłącznie odwołania do `/admin/assets/...` (wklejony fragment).
- [ ] `npm run build -w @ordynariat/admin` przechodzi z `base` wziętym z env, nie z wartości wpisanej na sztywno.
- [ ] Panel renderuje się poprawnie pod `http://localhost:5174/admin/` i pod `http://localhost:8080/admin/`.
- [ ] Layout nie zawiera dolnej nawigacji mobilnej z aplikacji pielgrzyma; menu jest w pasku bocznym.

**Dowód wykonania (wymagany w PR):**
- `npm run build -w @ordynariat/admin` → wklejony fragment `dist/index.html` z `/admin/assets/`.
- Zrzut ekranu panelu pod `http://localhost:8080/admin/pielgrzymki` (przez Caddy z D-04) z widoczną pustą tabelą i poprawnie wczytanym CSS.
- `npm run test -w @ordynariat/admin -- base routes` → wklejony wynik.

**ADR:** ADR-0007 (osobna aplikacja, `base = /admin/`, brak segmentu pielgrzymki w ścieżce), ADR-0004 (Vuetify 4, wspólny motyw), ADR-0001 (workspace).
**Ryzyka / uwagi:** Zmiana `base` po wdrożeniu wymaga przebudowy obrazu — nie ustawiaj `base` przez zmienną runtime. Panel nie może importować niczego z `apps/web` (poza komponentami przeniesionymi do `packages/ui` w E3-02).

---

## E3-02 — Guard roli `admin` i logowanie w panelu

**Cel:** panel wymaga zalogowanego użytkownika z rolą `admin`: guard przekierowuje niezalogowanych na `/admin/logowanie`, użytkownik z rolą `user` widzi ekran „brak uprawnień”, a logowanie odbywa się tym samym przepływem OTP co w aplikacji pielgrzyma.

**Kontekst:** ADR-0007 pkt 6: sam brak linku nie jest zabezpieczeniem — router panelu musi mieć globalny `beforeEach` sprawdzający token i rolę, a API dodatkowo odrzuca żądania nieuprawnione (obrona w głąb). ADR-0003 pkt 10: rola jest polem w rekordzie użytkownika; rola `admin` nadawana jest ręcznie (E3-11). Nie tworzymy osobnego mechanizmu logowania — to ten sam OTP.

**Zależy od:** E3-01, F-08

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/app/router/guards.ts` | `requireAdminContext`, `requireAdmin`, `redirectIfAuthenticated` |
| utwórz | `apps/admin/src/features/auth/views/AdminLoginView.vue` | ekran e-mail + kod (OTP) dla organizatora |
| utwórz | `apps/admin/src/features/auth/views/AdminOtpView.vue` | ekran kodu OTP |
| utwórz | `apps/admin/src/features/auth/stores/adminSession.ts` | sesja panelu (token, użytkownik, rola) |
| utwórz | `apps/admin/src/features/auth/views/NoAccessView.vue` | ekran „brak uprawnień” dla roli `user` |
| przenieś | `apps/web/src/features/auth/components/OtpCodeInput.vue` → `packages/ui/src/components/OtpCodeInput.vue` | komponent używany przez obie aplikacje (AGENTS.md §6) |
| przenieś | `apps/web/src/features/auth/components/ResendCooldown.vue` → `packages/ui/src/components/ResendCooldown.vue` | jak wyżej |

**Jak to zrobić (kroki):**
1. Przenieś `OtpCodeInput` i `ResendCooldown` z `apps/web` do `packages/ui` (uzasadnienie: używa ich panel — AGENTS.md §6) i zaktualizuj importy w `apps/web/src/features/auth`. Przeniesienie jest częścią tego zadania, nie „przy okazji” — bez niego powstałaby kopia.
2. `AdminLoginView` i `AdminOtpView` używają `authRepo.requestOtp` i `authRepo.verifyOtp` z F-04 (te same endpointy; brak osobnego API dla panelu).
3. Guard `beforeEach`: brak sesji → `/admin/logowanie?redirect=<ścieżka>`; sesja z rolą `user` → `/admin/brak-dostepu` (bez wylogowywania — użytkownik może być jednocześnie pielgrzymem); brak kontekstu pielgrzymki na trasie z `requiresAdminContext` → przekierowanie na `/admin/pielgrzymki` z komunikatem.
4. Po zalogowaniu: jeśli `user.role !== 'admin'`, pokaż ekran „brak uprawnień” z informacją „Poproś administratora o nadanie roli” i przyciskiem wylogowania. Nie ujawniaj, ile rekordów istnieje ani jakie uprawnienia ma inny użytkownik.
5. Wylogowanie: `signOut()` z F-08 (bez przeładowania strony), przekierowanie na `/admin/logowanie`, wyczyszczenie cache panelu.
6. `adminSessionStore` może współdzielić implementację z `session.ts` z F-08, ale musi być osobną instancją w aplikacji panelu (dwie aplikacje = dwa konteksty, nie współdzielimy store'a przez import z `apps/web`).
7. Dodaj obsługę `401` z ‹onUnauthorized› (F-08) w kontekście panelu: przekierowanie na `/admin/logowanie` z zachowaniem `redirect`.

**Kontrakt / interfejsy:**
- `useAdminSession()` → `{ status, user, isAdmin, isAuthenticated, signIn, signOut, handleUnauthorized }` — ten sam kształt co `useSession()` z F-08, osobna implementacja w aplikacji panelu.
- Guard `requireAdminContext` używa `meta.requiresAdminContext = true` oraz store'a kontekstu z E3-03.
- Komponenty `OtpCodeInput` (props `{ modelValue: string; length?: 6; disabled?: boolean }`) i `ResendCooldown` (props `{ resendAvailableAt: string; loading?: boolean }`, emituje `resend`) dostępne z `@ordynariat/ui`.
- `data-testid`: `admin-login-email`, `admin-login-submit`, `admin-otp-code`, `admin-no-access`.

**Testy (obowiązkowe):**
- `apps/admin/src/app/router/__tests__/guards.spec.ts`: (a) brak sesji → `/admin/logowanie?redirect=/admin/pielgrzymki`; (b) sesja z rolą `user` → `/admin/brak-dostepu`, bez żądania do kolekcji; (c) sesja z rolą `admin` bez kontekstu na trasie z `requiresAdminContext` → `/admin/pielgrzymki`.
- Test negatywny: token `admin` wygasły w trakcie pracy → pierwszy `401` z API przekierowuje na logowanie dokładnie raz.
- Test współdzielenia: `apps/admin` nie importuje niczego ze ścieżki `apps/web/...` (test skanujący importy).
- Komenda: `npm run test -w @ordynariat/admin -- guards`.

**Kryteria akceptacji:**
- [ ] Wejście bezpośrednio na `/admin/uzytkownicy` bez zalogowania nie pokazuje ani jednego rekordu (nawet przez mgnienie).
- [ ] Użytkownik z rolą `user` nie może wywołać żadnego żądania do kolekcji panelu.
- [ ] Logowanie w panelu używa OTP na e-mail, bez hasła (ADR-0003).
- [ ] Komponenty OTP istnieją wyłącznie w `packages/ui` (brak duplikatu w `apps/web` i `apps/admin`).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- guards` → wklejony wynik.
- Zrzuty ekranu: logowanie panelu, ekran „brak uprawnień”, przekierowanie po wygaśnięciu sesji.
- Wklejony wynik `grep -rn "apps/web" apps/admin/src` (oczekiwane: brak trafień).

**ADR:** ADR-0007 pkt 6 (guard w routerze + obrona w głąb po stronie API), ADR-0003 (OTP, rola jako pole rekordu).
**Ryzyka / uwagi:** Guard kliencki nie jest zabezpieczeniem — reguły dostępu w PocketBase (E1, R-11) muszą odrzucać żądania roli `user` niezależnie od tego, co robi frontend. Nie dodawaj ekranu rejestracji w panelu — konta powstają przez logowanie OTP, rolę nadaje administrator (E3-11).

---

## E3-03 — Przełącznik kontekstu pielgrzymki z zawsze widocznym wskaźnikiem

**Cel:** organizator wybiera pielgrzymkę, na której pracuje, a wybór jest widoczny w pasku górnym panelu i w nagłówkach ekranów — żeby nigdy nie edytował danych niewłaściwej pielgrzymki.

**Kontekst:** AGENTS.md §1 wymienia to jako wymaganie bezpieczeństwa, a ADR-0007 pkt 8 dopuszcza jawny identyfikator pielgrzymki w trasach panelu (inaczej niż w aplikacji pielgrzyma). Mockupy nie mają żadnego selektora — są zaszyte na jedną pielgrzymkę (`docs/recon/02-stitch-design-spec.md` §6.2). Dzisiejszy prototyp nie ma nawet użytkownika, więc problem nie występuje — pojawi się wraz z panelem i musi być rozwiązany od pierwszego ekranu.

**Zależy od:** E3-01, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/context/stores/adminPilgrimageContext.ts` | aktywna pielgrzymka panelu, lista dostępnych, wybór |
| utwórz | `apps/admin/src/features/context/persistence/selectedPilgrimage.ts` | klucz `ordynariat:admin:pilgrimage` |
| utwórz | `apps/admin/src/features/context/components/ContextBar.vue` | pasek z nazwą pielgrzymki, datami i przyciskiem zmiany |
| zmień | `packages/ui/src/components/PilgrimageSwitcher.vue` | wariant `admin`: pełna nazwa + zakres dat + liczba uczestników |
| utwórz | `apps/admin/src/features/context/components/ContextGuardBanner.vue` | baner ostrzegawczy, gdy brak kontekstu |

**Jak to zrobić (kroki):**
1. `adminPilgrimageContextStore`: `{ available: Pilgrimage[]; activeId: string | null; active: Pilgrimage | null; status }`; akcje `load()`, `select(id)`, `clear()`.
2. Zapis wyboru pod kluczem `ordynariat:admin:pilgrimage` (oddzielnie od aplikacji pielgrzyma — organizator i pielgrzym to różne konteksty na tym samym urządzeniu).
3. `ContextBar` renderowany w `AdminShell` pod paskiem górnym: nazwa pielgrzymki, zakres dat, liczba grup; przycisk „Zmień pielgrzymkę” otwiera `PilgrimageSwitcher`.
4. Wskaźnik MUSI być widoczny na każdym ekranie z `requiresAdminContext`: dodatkowo w nagłówku tabeli uczestników, w tytule dialogu edycji i w nagłówku eksportu.
5. Zmiana kontekstu: wyczyść cache danych poprzedniej pielgrzymki (`clearPilgrimage` z F-06), zresetuj store'y feature, zapisz nowy wybór. Przy niezapisanych zmianach w formularzu pokaż potwierdzenie.
6. Wejście na trasę z `requiresAdminContext` bez kontekstu: `ContextGuardBanner` z akcją wyboru, a nie pusty ekran (guard z E3-02 przekierowuje na `/admin/pielgrzymki`).
7. Trasy z jawnym `:id` (`/admin/pielgrzymki/:id/uczestnicy`) ustawiają kontekst na `id` z adresu i nadpisują zapisany wybór — tak, żeby link do konkretnej pielgrzymki działał po wklejeniu.

**Kontrakt / interfejsy:**
- `useAdminPilgrimageContext()` → `{ active: ComputedRef<Pilgrimage | null>; available: ComputedRef<Pilgrimage[]>; hasContext: ComputedRef<boolean>; load(): Promise<Result<Pilgrimage[]>>; select(id: string): Promise<void>; clear(): void }`
- Klucz `ordynariat:admin:pilgrimage`: `{ id: string; name: string; selectedAt: string }`.
- Każde repozytorium panelu przyjmuje `pilgrimageId` jawnie jako parametr — zakaz czytania kontekstu wewnątrz repozytorium (testowalność).
- `data-testid`: `admin-context-bar`, `admin-context-name`, `admin-context-change`, `admin-context-missing`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/context/__tests__/context.spec.ts`: (a) wybór pielgrzymki zapisuje się i jest odtwarzany po odświeżeniu; (b) trasa `/admin/pielgrzymki/B/uczestnicy` ustawia kontekst na `B` i nadpisuje zapisany `A`; (c) zmiana kontekstu czyści cache poprzedniej pielgrzymki (asercja na wywołanie `clearPilgrimage`).
- Test negatywny: brak kontekstu + trasa wymagająca kontekstu → widoczny `ContextGuardBanner`, żadnego żądania do kolekcji `participants`.
- Komenda: `npm run test -w @ordynariat/admin -- context`.

**Kryteria akceptacji:**
- [ ] Nazwa aktywnej pielgrzymki jest widoczna na każdym ekranie panelu z danymi (zrzuty ekranu dla tabeli i dialogu edycji).
- [ ] Zmiana kontekstu nie wymaga przeładowania strony i nie zostawia danych poprzedniej pielgrzymki.
- [ ] Link do `/admin/pielgrzymki/:id/uczestnicy` po wklejeniu ustawia właściwy kontekst.
- [ ] Kontekst panelu i kontekst aplikacji pielgrzyma są niezależne (dwa różne klucze w `localStorage`).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- context` → wklejony wynik.
- Zrzuty ekranu: pasek kontekstu, dialog zmiany, baner braku kontekstu.
- Wklejony zrzut `localStorage` z dwoma kluczami kontekstu.

**ADR:** ADR-0007 pkt 8 (jawny identyfikator pielgrzymki w trasach panelu), ADR-0005 (czyszczenie cache przy zmianie kontekstu).
**Ryzyka / uwagi:** Rozjazd między adresem a kontekstem (np. `:id` w URL i inny `activeId` w store) musi być rozstrzygany na korzyść adresu przy wejściu na trasę — inaczej organizator edytuje dane innej pielgrzymki, niż widzi w adresie.

---

## E3-04 — Tabela uczestników (`VDataTableServer`: paginacja, sort, filtr server-side)

**Cel:** lista uczestników aktywnej pielgrzymki działa na `VDataTableServer`: paginacja, sortowanie i filtrowanie wykonywane po stronie API, z zaznaczaniem wierszy, filtrem statusu i wyszukiwaniem odpornym na diakrytyki.

**Kontekst:** ADR-0004 pkt 3 wskazuje `VDataTableServer` jako bazę panelu, a `docs/recon/03-ui-framework-eval.md` (źródło M15) potwierdza jego API. Ręczna tabela z prototypu nie istnieje (panel to nowa funkcja), ale model danych jest znany z ADR-0010 pkt 2. Wymaganie „Airtable-like” z `README.md` §1 oznacza gęsty wiersz, sortowanie po kolumnach i szybkie filtrowanie — bez pobierania całej kolekcji do przeglądarki (przy tysiącach uczestników to warunek wydajności).

**Zależy od:** E3-02, E3-03, F-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/participants/views/ParticipantsListView.vue` | tabela z nagłówkiem kontekstu i paskiem narzędzi |
| utwórz | `apps/admin/src/features/participants/components/ParticipantsTable.vue` | `VDataTableServer` z kolumnami i slotami |
| utwórz | `apps/admin/src/features/participants/components/ParticipantsToolbar.vue` | wyszukiwanie, filtr statusu, filtr grupy, przycisk eksportu |
| utwórz | `apps/admin/src/features/participants/stores/participantsTable.ts` | stan tabeli (strona, rozmiar, sort, filtry, zaznaczenie) |
| utwórz | `packages/api-client/src/repositories/participantsAdminRepo.ts` | `list(query)` z paginacją i filtrami, `countByStatus()` |

**Jak to zrobić (kroki):**
1. Kolumny: `lastName`, `firstName`, `group`, `status` (chip z `ParticipantStatusChip` z F-05), `phone`, `email` (maskowany do postaci `j***@example.com` w widoku listy — pełny adres tylko w widoku rekordu), `createdAt`, akcje („Otwórz”, „Edytuj”).
2. `v-data-table-server` z `:items-length`, `:loading`, `v-model:options`; zdarzenie `update:options` mapuj na `TableQuery` i wołaj `participantsAdminRepo.list(query)`. Zakaz pobierania wszystkich rekordów i filtrowania w przeglądarce.
3. `TableQuery` → zapytanie PocketBase: `page`, `perPage` (25/50/100), `sort` (`-created`, `lastName`, `status`), `filter` składany z: `pilgrimage = "..."`, `status = "..."`, `group = "..."`, oraz wyszukiwania `(firstName ~ "..." || lastName ~ "...")`.
4. Wyszukiwanie: pole tekstowe z opóźnieniem 300 ms; normalizacja frazy przez `normalizeForSearch` (F-15) po stronie klienta nie wystarczy do filtra PocketBase — dodatkowo zapisuj `searchIndex` (pola `firstName + lastName + email` małymi literami bez diakrytyków) w rekordzie uczestnika, uzupełniane hookiem po stronie API (E1). Filtr działa na tym polu.
5. Zaznaczanie wierszy: `show-select` z `item-value="id"`; pasek akcji zbiorczych pojawia się po zaznaczeniu (zmiana statusu, przypisanie do grupy — E3-07, eksport zaznaczonych — E3-13).
6. Ikona klucza kolumny sortowania i `aria-sort` muszą być ustawiane przez Vuetify; nie nadpisuj nagłówków własnym `<th>` bez atrybutów ARIA.
7. Adres listy zapisuje stan tabeli w `query` (`?page=2&sort=lastName&status=confirmed`), żeby organizator mógł wysłać link do konkretnego widoku; przy braku parametrów stosuj wartości domyślne.
8. Wiersz „brak wyników” pokazuje `EmptyState` z akcją „Wyczyść filtry”.

**Kontrakt / interfejsy:**
- `interface TableQuery { page: number; perPage: number; sortBy: string | null; sortDesc: boolean; search: string; pilgrimageId: string; status?: ParticipantStatus; groupId?: string }`
- `participantsAdminRepo.list(query: TableQuery): Promise<Result<Paginated<Participant>>>` oraz `countByStatus(pilgrimageId): Promise<Result<Record<ParticipantStatus, number>>>`.
- `useParticipantsTableStore()` → `{ query: Ref<TableQuery>; items: Ref<Participant[]>; total: Ref<number>; loading: Ref<boolean>; selected: Ref<string[]>; setQuery(patch: Partial<TableQuery>): void; refresh(): Promise<void> }`
- `data-testid`: `admin-participants-table`, `admin-participants-search`, `admin-participants-status-filter`, `admin-row-<id>`, `admin-participants-empty`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/participants/__tests__/participantsTable.spec.ts` (MSW): (a) zmiana strony wysyła `page=2` i nie pobiera ponownie strony 1; (b) sortowanie po nazwisku wysyła `sort=-lastName`; (c) filtr statusu zawęża `filter` i resetuje stronę do 1.
- Test negatywny: API zwraca `500` → tabela pokazuje komunikat błędu z przyciskiem „Spróbuj ponownie” i zachowuje poprzednie dane na ekranie (bez pustej tabeli).
- Test prywatności: w widoku listy adres e-mail jest zamaskowany (`j***@example.com`); pełny adres pojawia się dopiero w widoku rekordu i jest to udokumentowane w testach.
- Komenda: `npm run test -w @ordynariat/admin -- participantsTable`.

**Kryteria akceptacji:**
- [ ] Przy 2000 rekordach tabela pobiera wyłącznie jedną stronę danych (weryfikacja w zakładce Network).
- [ ] Paginacja, sortowanie i filtry działają po stronie serwera, a stan jest odzwierciedlony w adresie URL.
- [ ] Lista pokazuje wyłącznie uczestników aktywnej pielgrzymki (test z dwiema pielgrzymkami).
- [ ] Adresy e-mail na liście są maskowane.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- participantsTable` → wklejony wynik.
- Zrzut ekranu zakładki Network z jednym żądaniem zawierającym `page=2&perPage=50`.
- Zrzuty ekranu tabeli: stan z danymi, stan pusty, stan błędu.

**ADR:** ADR-0004 pkt 3 (`VDataTableServer`), ADR-0010 pkt 2 i 6 (zakres danych i dostęp), ADR-0007 pkt 8 (kontekst pielgrzymki).
**Ryzyka / uwagi:** Pole `searchIndex` wymaga migracji i hooka w E1 — bez niego wyszukiwanie po diakrytykach będzie niepełne. Maskowanie e-maila w liście nie zastępuje reguł dostępu: pełne dane musi chronić API.

---

## E3-05 — Widok i edycja rekordu uczestnika (dialog + trasa)

**Cel:** organizator otwiera pełny rekord uczestnika, edytuje dozwolone pola w dialogu, widzi historię zgód i status zapisu, a każda zmiana jest zapisana przez API z komunikatem wyniku.

**Kontekst:** `docs/recon/02-stitch-design-spec.md` §6.2 nie zawiera żadnego wzorca edycji — dialog budujemy na `v-dialog` z formularzem (ADR-0004 pkt 3 dopuszcza dialog albo edycję inline; wybieramy dialog, bo edycja inline w tabeli serwerowej myli się z sortowaniem i zaznaczaniem). ADR-0010 pkt 2 wylicza pola, które wolno przechowywać; pole PESEL jest domyślnie wyłączone.

**Zależy od:** E3-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/participants/views/ParticipantDetailView.vue` | trasa `/admin/uczestnicy/:id` — pełny rekord |
| utwórz | `apps/admin/src/features/participants/components/ParticipantEditDialog.vue` | dialog edycji z walidacją zod |
| utwórz | `apps/admin/src/features/participants/components/ParticipantConsentsPanel.vue` | lista zgód z datą i wersją treści |
| utwórz | `apps/admin/src/features/participants/components/ParticipantAuditTrail.vue` | ślad zmian (kto, kiedy, jakie pole) |
| zmień | `packages/api-client/src/repositories/participantsAdminRepo.ts` | `getById(id)`, `update(id, patch)`, `history(id)` |

**Jak to zrobić (kroki):**
1. `ParticipantDetailView` pokazuje wszystkie pola rekordu, status, grupę, zgody i ślad zmian; identyfikator rekordu pochodzi z adresu, nie z zaznaczenia w tabeli (link ma działać po wklejeniu).
2. Edycja w dialogu otwieranym z tabeli (akcja „Edytuj”) oraz z widoku rekordu; formularz korzysta ze schematu `participantEditSchema` z F-03 rozszerzonego o pola administracyjne: `status`, `groupId`, `notes` (notatka organizatora).
3. Walidacja po stronie klienta i serwera: błąd `422` mapuj na konkretne pola (`details.path`), błąd `409` (konflikt wersji) → komunikat „Rekord został zmieniony przez inną osobę — odśwież dane”, bez cichego nadpisania.
4. Optymistyczna blokada: każde żądanie aktualizacji wysyła `updatedAt` odczytane przy pobraniu; API odrzuca zapis, jeśli rekord zmienił się w międzyczasie (wymaga obsługi w E1).
5. Po zapisie odśwież wiersz w tabeli (bez pełnego przeładowania listy) i pokaż `v-snackbar` z wynikiem.
6. Pole PESEL: pokazuj wyłącznie wtedy, gdy pielgrzymka ma je włączone w konfiguracji; w przeciwnym razie pole jest ukryte i nie wysyłane (ADR-0010 pkt 2).
7. Dane o zdrowiu pokazuj w osobnej sekcji z ostrzeżeniem „dane szczególnej kategorii — dostęp tylko dla organizatora” i nie umieszczaj ich w eksporcie zbiorczym domyślnie (E3-13).
8. Każde otwarcie pełnego rekordu zapisuj w logu dostępu jako akcję `participant.view` (kontrakt z E3-12).

**Kontrakt / interfejsy:**
- `participantsAdminRepo.getById(id): Promise<Result<Participant>>`, `update(id, patch: ParticipantAdminEdit): Promise<Result<Participant>>`, `history(id): Promise<Result<AuditEntry[]>>`.
- `interface ParticipantAdminEdit { status?: ParticipantStatus; groupId?: string | null; notes?: string | null; phone?: string; shirtSize?: string | null; healthNotes?: string | null; emergencyContact?: { name: string; phone: string } }`
- `interface AuditEntry { readonly id: string; readonly actorEmail: string; readonly field: string; readonly oldValue: string | null; readonly newValue: string | null; readonly changedAt: string }`
- `data-testid`: `admin-participant-detail`, `admin-participant-edit`, `admin-participant-status`, `admin-participant-consents`, `admin-participant-audit`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/participants/__tests__/participantEdit.spec.ts`: (a) zmiana statusu wysyła `PATCH` wyłącznie ze zmienionym polem; (b) odpowiedź `409` pokazuje komunikat o konflikcie i NIE nadpisuje danych w formularzu; (c) błąd `422` wskazuje konkretne pole.
- Test negatywny: próba zapisu bez roli `admin` (symulowana odpowiedź `403`) → komunikat „brak uprawnień”, brak zmiany w interfejsie.
- Test RODO: pole PESEL nie występuje w formularzu, gdy pielgrzymka go nie wymaga.
- Komenda: `npm run test -w @ordynariat/admin -- participantEdit`.

**Kryteria akceptacji:**
- [ ] Edycja jest możliwa z tabeli i z widoku rekordu, zawsze w dialogu z potwierdzeniem zapisu.
- [ ] Konflikt edycji dwóch organizatorów nie kończy się cichym nadpisaniem danych.
- [ ] Widok rekordu pokazuje listę zgód z datą i wersją treści.
- [ ] Otwarcie rekordu tworzy wpis w logu dostępu.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- participantEdit` → wklejony wynik.
- Zrzuty ekranu: widok rekordu, dialog edycji, komunikat konfliktu.
- Wklejony wpis z `access_logs` o akcji `participant.view`.

**ADR:** ADR-0010 pkt 2 i 3 (zakres danych i zgody), ADR-0004 pkt 3 (dialog edycji), ADR-0007 (trasa z identyfikatorem rekordu).
**Ryzyka / uwagi:** Ślad zmian (audit trail) musi być zapisywany po stronie API, nie w przeglądarce — inaczej nie ma wartości dowodowej. Nie dodawaj edycji inline w tabeli: przy sortowaniu i zaznaczaniu wierszy prowadzi do pomyłek.

---

## E3-06 — CRUD pielgrzymek

**Cel:** organizator tworzy, edytuje i archiwizuje pielgrzymki; każda pielgrzymka ma nazwę, zakres dat, status (planowana, aktywna, zakończona) i konfigurację zbieranych danych.

**Kontekst:** system obsługuje wiele pielgrzymek równocześnie (AGENTS.md §1), a prototyp znał tylko jedną, zaszyta w `plan.json`. Konfiguracja zbieranych danych (czy wymagane są dane o zdrowiu, czy PESEL) jest podstawą działania formularza zapisu (F-10) i zgód (R-02), więc musi być edytowalna z panelu, a nie wpisana w kod.

**Zależy od:** E3-02, E3-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/pilgrimages/views/PilgrimagesListView.vue` | lista pielgrzymek z filtrem statusu |
| utwórz | `apps/admin/src/features/pilgrimages/views/PilgrimageDetailView.vue` | szczegóły i konfiguracja pielgrzymki |
| utwórz | `apps/admin/src/features/pilgrimages/components/PilgrimageFormDialog.vue` | formularz tworzenia i edycji |
| utwórz | `apps/admin/src/features/pilgrimages/components/PilgrimageDataPolicyForm.vue` | konfiguracja zbieranych danych (zdrowie, PESEL, koszulka) |
| utwórz | `packages/api-client/src/repositories/pilgrimagesAdminRepo.ts` | `list`, `create`, `update`, `archive` |

**Jak to zrobić (kroki):**
1. Lista pielgrzymek: nazwa, zakres dat, liczba uczestników, status, akcje („Otwórz”, „Uczestnicy”, „Archiwizuj”); sortowanie po dacie rozpoczęcia malejąco.
2. Formularz: `name` (wymagane), `slug` (generowany z nazwy, unikalny), `startDate`/`endDate` (wymagane, `endDate >= startDate`), `status` (`planned | active | finished | archived`), `description`, `consentTextVersion` (wersja treści klauzuli — powiązanie z R-02).
3. `PilgrimageDataPolicyForm`: przełączniki `requiresHealthData`, `requiresPesel`, `requiresShirtSize`, `requiresEmergencyContact`; zmiana tych flag NIE modyfikuje już zebranych danych, tylko wpływa na formularz zapisu (F-10) i walidację zgód (R-02).
4. Archiwizacja zamiast usuwania: ustawienie `status = 'archived'` ukrywa pielgrzymkę z listy wyboru w aplikacji pielgrzyma, ale zachowuje dane do czasu retencji (ADR-0010 pkt 4). Twarde usunięcie pielgrzymki z danymi uczestników wymaga potwierdzenia z przepisaniem nazwy i jest logowane (`pilgrimage.delete`).
5. Walidacja: nazwa unikalna w obrębie roku; zakres dat nie może się nakładać na aktywną pielgrzymkę o tej samej nazwie — ostrzeżenie, nie blokada.
6. Zmiana konfiguracji danych po rozpoczęciu zapisów wymaga potwierdzenia z informacją, ilu uczestników ma już wypełnione pola, których dotyczy zmiana.
7. Każda operacja zapisu jest logowana w `access_logs` (akcje `pilgrimage.create`, `pilgrimage.update`, `pilgrimage.archive`) — kontrakt z E3-12.

**Kontrakt / interfejsy:**
- `pilgrimagesAdminRepo.list(): Promise<Result<Pilgrimage[]>>`, `create(input: PilgrimageInput)`, `update(id, patch: Partial<PilgrimageInput>)`, `archive(id)`.
- `interface PilgrimageInput { name: string; slug: string; startDate: string; endDate: string; status: 'planned' | 'active' | 'finished' | 'archived'; description: string; consentTextVersion: string; requiresHealthData: boolean; requiresPesel: boolean; requiresShirtSize: boolean; requiresEmergencyContact: boolean }`
- `data-testid`: `admin-pilgrimages-list`, `admin-pilgrimage-create`, `admin-pilgrimage-form`, `admin-pilgrimage-data-policy`, `admin-pilgrimage-row-<id>`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/pilgrimages/__tests__/pilgrimageForm.spec.ts`: (a) `endDate` wcześniejsza niż `startDate` blokuje zapis; (b) `slug` generowany z nazwy jest unikalny (druga pielgrzymka o tej samej nazwie dostaje sufiks); (c) zmiana `requiresHealthData` z `true` na `false` pokazuje ostrzeżenie o istniejących danych.
- Test negatywny: archiwizacja pielgrzymki z aktywnymi zapisami nie usuwa rekordów uczestników (asercja na brak wywołania `DELETE`).
- Komenda: `npm run test -w @ordynariat/admin -- pilgrimageForm`.

**Kryteria akceptacji:**
- [ ] Pielgrzymka archiwalna nie pojawia się na liście wyboru w aplikacji pielgrzyma (test integracyjny z E6).
- [ ] Zmiana konfiguracji zbieranych danych nie modyfikuje istniejących rekordów uczestników.
- [ ] Twarde usunięcie pielgrzymki wymaga potwierdzenia i jest zapisane w logu dostępu.
- [ ] Formularz waliduje zakres dat i pokazuje komunikaty po polsku.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- pilgrimageForm` → wklejony wynik.
- Zrzuty ekranu listy, formularza i sekcji konfiguracji danych.
- Wklejone wpisy z `access_logs` dla `pilgrimage.create` i `pilgrimage.archive`.

**ADR:** ADR-0010 pkt 2 i 4 (zakres danych, archiwizacja, retencja), ADR-0007 pkt 7 (trasy panelu).
**Ryzyka / uwagi:** Usunięcie pielgrzymki z danymi osobowymi to operacja nieodwracalna — AGENTS.md §13 pkt 2 wymaga zgody człowieka przed wykonaniem takiej migracji na produkcji. Flagi konfiguracji muszą być respektowane przez API, nie tylko przez formularz.

---

## E3-07 — CRUD grup i przypisanie uczestników do grup

**Cel:** organizator tworzy grupy w obrębie pielgrzymki, nadaje im kolory i sektory oraz przypisuje uczestników pojedynczo i zbiorczo z tabeli.

**Kontekst:** mockup wydarzenia pokazuje grupy z kolorami (`#FFD700`, `#0000FF`, `#4B5320`) — w prototypie grupy renderowane są jako płaskie chipy „nazwa · sektor” bez koloru, a `plan.json` nie ma pola koloru (`docs/recon/02-stitch-design-spec.md` §6.1). Model grupy jest potrzebny aplikacji pielgrzyma (F-13), więc panel musi nim zarządzać. Przypisanie zbiorcze jest jedynym sposobem pracy przy kilkuset uczestnikach.

**Zależy od:** E3-06, E3-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/groups/views/GroupsView.vue` | lista grup z liczbą uczestników |
| utwórz | `apps/admin/src/features/groups/components/GroupFormDialog.vue` | tworzenie i edycja grupy (nazwa, sektor, kolor) |
| utwórz | `apps/admin/src/features/groups/components/GroupColorPicker.vue` | wybór koloru z ograniczonej palety grup |
| utwórz | `apps/admin/src/features/groups/components/AssignParticipantsDialog.vue` | przypisanie zbiorcze zaznaczonych uczestników |
| utwórz | `packages/api-client/src/repositories/groupsAdminRepo.ts` | `list`, `create`, `update`, `remove`, `assignParticipants` |

**Jak to zrobić (kroki):**
1. Lista grup: nazwa, sektor, kolor (swatch 16 px), liczba uczestników, akcje; sortowanie po nazwie.
2. `GroupColorPicker`: ograniczona paleta (8 kolorów o kontraście ≥ 4,5:1 na tle białym i ciemnym), zapisywana jako HEX w polu `color`. Zakaz wpisywania dowolnego koloru — paleta chroni przed nieczytelnymi swatchami i przed kolorami poza identyfikacją wizualną.
3. `AssignParticipantsDialog`: przyjmuje listę zaznaczonych identyfikatorów z tabeli (E3-04), pozwala wybrać grupę i tryb („przypisz”, „przenieś z innych grup”, „usuń z grupy”); po operacji odśwież tabelę.
4. Operacje zbiorcze wysyłaj w partiach po 50 rekordów (SQLite ma jednego zapisującego — ADR-0002, konsekwencje negatywne) i pokazuj postęp.
5. Usunięcie grupy z przypisanymi uczestnikami: pytaj, czy przenieść ich do innej grupy, czy zostawić bez grupy; nigdy nie usuwaj rekordów uczestników.
6. Każda operacja logowana w `access_logs` (akcje `group.create`, `group.update`, `group.remove`, `group.assign`).

**Kontrakt / interfejsy:**
- `groupsAdminRepo.list(pilgrimageId)`, `create(input)`, `update(id, patch)`, `remove(id, options: { reassignTo?: string | null })`, `assignParticipants(pilgrimageId, participantIds: string[], groupId: string | null): Promise<Result<{ updated: number }>>`.
- `interface Group { readonly id: string; readonly pilgrimageId: string; readonly name: string; readonly sector: string; readonly color: string; readonly participantsCount: number }`
- `GROUP_COLORS` (8 wartości HEX) w `packages/shared/src/constants/groupColors.ts` — wspólne dla panelu i aplikacji pielgrzyma.
- `data-testid`: `admin-groups-list`, `admin-group-form`, `admin-group-color-<hex>`, `admin-group-assign`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/groups/__tests__/groups.spec.ts`: (a) przypisanie 120 uczestników wysyła trzy partie po 50/50/20; (b) usunięcie grupy z opcją przeniesienia aktualizuje rekordy uczestników i nie usuwa żadnego z nich; (c) kolor spoza palety jest odrzucany przez walidację.
- Test negatywny: przypisanie uczestnika z innej pielgrzymki (identyfikator spoza kontekstu) kończy się błędem `forbidden` po stronie API i komunikatem w UI.
- Komenda: `npm run test -w @ordynariat/admin -- groups`.

**Kryteria akceptacji:**
- [ ] Kolory grup pochodzą z jednej stałej `GROUP_COLORS` używanej także przez aplikację pielgrzyma.
- [ ] Operacja zbiorcza na 100+ uczestnikach nie blokuje interfejsu i pokazuje postęp.
- [ ] Usunięcie grupy nigdy nie usuwa uczestników.
- [ ] Liczba uczestników w grupie aktualizuje się po operacji bez przeładowania strony.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- groups` → wklejony wynik.
- Zrzuty ekranu listy grup, dialogu przypisania i paska postępu.
- Wklejone wpisy z `access_logs` dla `group.assign`.

**ADR:** ADR-0002 (partie zapisów przy jednym zapisującym), ADR-0010 pkt 2 (zakres danych), ADR-0004 (komponenty Vuetify).
**Ryzyka / uwagi:** Kolory grup trafiają do aplikacji pielgrzyma (F-13) — zmiana palety wymaga sprawdzenia kontrastu w obu motywach. Przypisywanie do grup nie może ujawniać uczestników spoza aktywnej pielgrzymki; kontrolę sprawdza test negatywny i reguły dostępu (R-11).

---

## E3-08 — CRUD treści: pieśni i modlitwy

**Cel:** organizator dodaje i edytuje pieśni (z liniami tekstu i akordami) oraz modlitwy, publikuje je lub wycofuje, a każda zapisana pieśń przechodzi walidację słownika akordów — ten sam niezmiennik, który w prototypie pilnował skrypt `check-chords.mjs`.

**Kontekst:** w prototypie treści są plikami w bundlu (`legacy/pielgrzym-vue/src/data/songs.json`, `prayers.json`), a niezmiennik „każdy akord z pieśni ma wpis w słowniku” pilnuje skrypt `check-chords.mjs:4` uruchamiany ręcznie (`docs/recon/01-frontend-audit.md`, inwentarz plików). Po przeniesieniu treści do bazy (F-14, F-15) ten niezmiennik musi być sprawdzany przy zapisie w panelu, inaczej pierwsza literówka w akordzie zepsuje diagramy u wszystkich pielgrzymów. ADR-0008 pkt 7 przewiduje pole `locale` na rekordach treści (domyślnie `pl`) — UI go nie filtruje, ale panel je ustawia.

**Zależy od:** E3-03, F-15

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/content/songs/views/SongsView.vue` | lista pieśni z filtrem kategorii i statusu |
| utwórz | `apps/admin/src/features/content/songs/components/SongFormDialog.vue` | formularz pieśni z edytorem linii |
| utwórz | `apps/admin/src/features/content/songs/components/SongLinesEditor.vue` | edycja tablicy `lines[{ text, chords }]` |
| utwórz | `apps/admin/src/features/content/prayers/views/PrayersView.vue` | lista modlitw |
| utwórz | `apps/admin/src/features/content/prayers/components/PrayerFormDialog.vue` | formularz modlitwy (tekst bez HTML) |
| utwórz | `packages/api-client/src/repositories/contentAdminRepo.ts` | `songs.*`, `prayers.*` (list, create, update, publish, unpublish, remove) |
| utwórz | `packages/shared/src/validation/chords.ts` | `validateSongChords(song, dictionary): ValidationIssue[]` |

**Jak to zrobić (kroki):**
1. `SongsView`: kolumny tytuł, kategoria, status (`draft`/`published`), liczba linii, `updatedAt`, akcje; filtr po kategorii i statusie; sortowanie po tytule.
2. `SongFormDialog`: pola `title`, `slug` (generowany z tytułu, unikalny w obrębie pielgrzymki), `category`, `author`, `tags[]`, `locale` (domyślnie `pl`), `published`.
3. `SongLinesEditor`: lista wierszy, każdy z polem tekstu i polem akordów (symbole rozdzielone spacją); przyciski dodaj/usuń/przenieś wiersz; podgląd na żywo (mini-render linii) po prawej stronie na szerokim ekranie.
4. Walidacja akordów: `validateSongChords` porównuje każdy symbol z `chords.json` (słownik pozostaje w bundlu klienta — audyt poz. 6) i zwraca listę problemów z numerem wiersza; zapis jest blokowany, dopóki lista nie jest pusta. NIE dodawaj nowego akordu „na skróty” — brakujący wpis wymaga zmiany słownika w kodzie i nowego wydania (świadome ograniczenie: słownik jest formatem `svguitar`, nie danymi domenowymi).
5. `PrayerFormDialog`: `title`, `category`, `lead` (krótkie wprowadzenie), `text` (`v-textarea`, akapity rozdzielone pustą linią), `order`, `published`. Treść zapisywana jako czysty tekst — panel nie przyjmuje HTML (AGENTS.md §5, R-07).
6. Publikacja: przycisk „Opublikuj” ustawia `published = true` i `publishedAt`; treści niepublicowane nie pojawiają się w aplikacji pielgrzyma (test integracyjny).
7. Podgląd: przycisk „Pokaż u pielgrzyma” otwiera nową kartę z `http://localhost:5173/spiewnik/<slug>` (lub `/modlitwy/<id>`) — działa tylko lokalnie/staging; na produkcji przycisk jest ukryty (flaga `VITE_APP_ENV`).
8. Każda zmiana treści jest logowana w `access_logs` (`song.update`, `prayer.update`) z identyfikatorem rekordu i wersją.

**Kontrakt / interfejsy:**
- `contentAdminRepo.songs.list(pilgrimageId, query)`, `songs.create(input)`, `songs.update(id, patch)`, `songs.setPublished(id, published: boolean)`, `songs.remove(id)`; analogicznie `prayers.*`.
- `interface SongInput { title: string; slug: string; category: string; author: string | null; tags: string[]; locale: 'pl'; lines: Array<{ text: string; chords: string }>; published: boolean }`
- `interface ValidationIssue { readonly line: number | null; readonly field: string; readonly messageKey: string }`
- `validateSongChords(song: SongInput, dictionary: ChordDictionary): ValidationIssue[]` — pusta tablica oznacza brak błędów.
- `data-testid`: `admin-songs-list`, `admin-song-form`, `admin-song-line-<n>`, `admin-song-publish`, `admin-prayers-list`, `admin-prayer-form`.

**Testy (obowiązkowe):**
- `packages/shared/src/validation/__tests__/chords.spec.ts`: (a) pieśń z akordami `D G A` i pełnym słownikiem → brak problemów; (b) pieśń z akordem `Hm7` spoza słownika → problem wskazujący numer wiersza; (c) wiersz bez akordów jest poprawny.
- `apps/admin/src/features/content/__tests__/songForm.spec.ts`: zapis z błędem akordu jest zablokowany, a komunikat wskazuje wiersz; po poprawce zapis przechodzi.
- Test negatywny: próba zapisania treści z HTML (`<b>`) w modlitwie jest odrzucana — treść zapisuje się jako tekst (asercja na brak tagów w payloadzie).
- Komenda: `npm run test -w @ordynariat/shared -- chords`, `npm run test -w @ordynariat/admin -- songForm`.

**Kryteria akceptacji:**
- [ ] Nie da się zapisać pieśni z akordem spoza słownika (błąd wskazuje wiersz).
- [ ] Treści niepublicowane nie są widoczne w aplikacji pielgrzyma.
- [ ] Modlitwa zapisana z HTML-em traci znaczniki (renderowanie bez `v-html`).
- [ ] Pole `locale` istnieje na każdym rekordzie treści i domyślnie ma wartość `pl`.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/shared -- chords` i `npm run test -w @ordynariat/admin -- songForm` → wklejone wyniki.
- Zrzuty ekranu: lista pieśni, edytor linii z widocznym błędem akordu, formularz modlitwy.
- Zrzut ekranu aplikacji pielgrzyma pokazujący nowo opublikowaną pieśń.

**ADR:** ADR-0008 pkt 7 (pole `locale`), ADR-0002 (treści w bazie, nie w bundlu), AGENTS.md §5 (zakaz HTML od użytkownika).
**Ryzyka / uwagi:** Słownik akordów pozostaje w kodzie (format biblioteki `svguitar`) — to świadomy dług: dodanie akordu wymaga wydania nowej wersji. Treści religijne mogą być chronione prawem autorskim — panel musi mieć pole `source`/`license` (uzupełnij, jeśli organizator tego wymaga; decyzja w N-08).

---

## E3-09 — CRUD planu: dni, wydarzenia, typ wydarzenia

**Cel:** organizator buduje plan pielgrzymki: dni z datą i trasą oraz wydarzenia z godziną, miejscem, typem, wskazaniami i kolorem liturgicznym; plan jest publikowany jednym przyciskiem.

**Kontekst:** `plan.json` prototypu ma jeden dzień i sześć wydarzeń, `day` jest etykietą używaną jako klucz `v-for`, a `time`/`end` to stringi `"HH:MM"` bez strefy (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 5). Model docelowy rozbija to na kolekcje `days` i `events` z datą ISO. Aplikacja pielgrzyma pokazuje stan „Plan nie został jeszcze opublikowany” (F-12), więc potrzebna jest jawna flaga publikacji planu, a nie publikowanie pojedynczych rekordów.

**Zależy od:** E3-03, F-13

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/content/plan/views/PlanAdminView.vue` | lista dni z zagnieżdżonymi wydarzeniami |
| utwórz | `apps/admin/src/features/content/plan/components/DayFormDialog.vue` | formularz dnia (data ISO, numer, trasa) |
| utwórz | `apps/admin/src/features/content/plan/components/EventFormDialog.vue` | formularz wydarzenia |
| utwórz | `apps/admin/src/features/content/plan/components/EventTypeSelect.vue` | wybór typu wydarzenia z ikoną |
| utwórz | `apps/admin/src/features/content/plan/components/TipsEditor.vue` | edycja listy wskazań |
| zmień | `packages/api-client/src/repositories/contentAdminRepo.ts` | `days.*`, `events.*`, `publishPlan(pilgrimageId)` |
| utwórz | `apps/admin/src/features/content/plan/composables/usePlanPublish.ts` | publikacja i wycofanie planu z potwierdzeniem |

**Jak to zrobić (kroki):**
1. `PlanAdminView`: lista dni posortowana po dacie, każdy dzień rozwija listę wydarzeń posortowanych po `startAt`; nagłówek dnia pokazuje datę, numer i trasę; akcje dzień: edytuj, usuń (z przeniesieniem wydarzeń lub kaskadą — patrz krok 5), dodaj wydarzenie.
2. `DayFormDialog`: `date` (`type="date"`, ISO), `number` (liczba całkowita, unikalna w pielgrzymce), `route` (tekst), `description`.
3. `EventFormDialog`: `type` (z `EventTypeSelect`), `title`, `startAt`/`endAt` (`type="time"` złożone z datą dnia w ISO UTC), `place`, `address`, `lat`/`lng` (opcjonalne, walidacja zakresu: −90..90, −180..180), `description`, `tips[]` (`TipsEditor`), `liturgicalColor` (opcjonalny, lista kolorów liturgicznych), `contact` (osoba kontaktowa z listy kontaktów pielgrzymki).
4. Walidacje: `endAt` po `startAt`; ostrzeżenie (nie blokada) przy nakładających się wydarzeniach; ostrzeżenie przy wydarzeniu bez współrzędnych, jeśli typ to `msza` lub `wymarsz` (te typy pojawiają się na mapie).
5. Usunięcie dnia: dialog z wyborem „usuń razem z wydarzeniami” albo „przenieś wydarzenia do innego dnia”; liczba wydarzeń podana w treści dialogu.
6. Publikacja: przycisk „Opublikuj plan” ustawia `planPublishedAt` na pielgrzymce; dopóki jest `null`, aplikacja pielgrzyma pokazuje stan pusty (F-12). Ponowna publikacja po edycji aktualizuje znacznik i pokazuje czas zmiany.
7. Kopiowanie planu: akcja „Skopiuj plan z innej pielgrzymki” tworzy dni i wydarzenia w aktywnej pielgrzymce (przydatne przy pielgrzymkach cyklicznych); nowe rekordy mają status niepublicowany do czasu zatwierdzenia.
8. Każda operacja logowana w `access_logs` (`day.*`, `event.*`, `plan.publish`).

**Kontrakt / interfejsy:**
- `contentAdminRepo.days.list(pilgrimageId)`, `days.create/update/remove(id, options: { cascadeEvents: boolean; moveToDayId?: string })`, `events.create/update/remove`, `publishPlan(pilgrimageId)`.
- `interface EventInput { dayId: string; type: EventType; title: string; startAt: string; endAt: string | null; place: string; address: string | null; lat: number | null; lng: number | null; description: string; tips: string[]; liturgicalColor: string | null; contactPersonId: string | null }`
- `EventType`: `pobudka | modlitwa | msza | wyklad | posilek | wymarsz | odpoczynek | inne` (F-03).
- `data-testid`: `admin-plan-days`, `admin-plan-day-<n>`, `admin-plan-event-<id>`, `admin-plan-add-event`, `admin-plan-publish`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/content/__tests__/planAdmin.spec.ts`: (a) `endAt` przed `startAt` blokuje zapis; (b) usunięcie dnia z `cascadeEvents: true` usuwa wydarzenia, a z `moveToDayId` przenosi je; (c) publikacja planu ustawia znacznik i odblokowuje widok w aplikacji pielgrzyma (test integracyjny z E6).
- Test negatywny: współrzędne poza zakresem (`lat = 120`) są odrzucane przez walidację i nie trafiają do API.
- Test stref czasowych: wydarzenie o 06:00 czasu lokalnego jest zapisane jako poprawna godzina UTC i wyświetlone z powrotem jako 06:00 (wstrzykiwany zegar, `TZ=UTC` w kontenerach — ADR-0003 pkt 2).
- Komenda: `npm run test -w @ordynariat/admin -- planAdmin`.

**Kryteria akceptacji:**
- [ ] Dzień ma datę ISO, a wydarzenie pełny znacznik czasu w UTC; w kodzie nie ma czasu jako stringu `"HH:MM"` w modelu domenowym.
- [ ] Plan niepublicowany nie jest widoczny w aplikacji pielgrzyma (stan pusty z F-12).
- [ ] Usunięcie dnia nigdy nie usuwa wydarzeń w sposób niezamierzony — zawsze jest jawny wybór.
- [ ] Współrzędne są walidowane zakresem przed wysłaniem.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- planAdmin` → wklejony wynik.
- Zrzuty ekranu: lista dni, formularz wydarzenia, dialog usunięcia dnia, przycisk publikacji.
- Zrzut ekranu aplikacji pielgrzyma po publikacji planu.

**ADR:** ADR-0002 (model danych w PocketBase), ADR-0003 pkt 2 (czas w UTC, `TZ=UTC`), ADR-0005 (znacznik świeżości danych u pielgrzyma).
**Ryzyka / uwagi:** Zmiana modelu `time/end` na znaczniki czasu wymaga migracji i przeliczenia istniejących danych — jeśli dane prototypu są importowane, konwersję wykonuje skrypt seed (E1). Publikacja planu jest operacją widoczną dla wszystkich uczestników — dodaj potwierdzenie z liczbą dni i wydarzeń.

---

## E3-10 — CRUD punktów mapy

**Cel:** organizator dodaje punkty mapy (postoje, punkty wody, atrakcje) i ustawia ich współrzędne klikając na mapie, a punkty pojawiają się u pielgrzyma na właściwej warstwie.

**Kontekst:** prototyp ma trzy seed-punkty w `places.json`, gdzie odległość jest sformatowanym tekstem „2,4 km”, a nie liczbą (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 5). Mockup mapy rozróżnia typy markerów: lokalizacja, postój, punkt wody (`docs/recon/02-stitch-design-spec.md` §6.1). Aplikacja pielgrzyma (F-17) pobiera punkty z kolekcji `map_points` i pokazuje je na warstwie „Atrakcje”.

**Zależy od:** E3-03, F-17

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/content/mapPoints/views/MapPointsView.vue` | tabela punktów + podgląd mapy |
| utwórz | `apps/admin/src/features/content/mapPoints/components/MapPointFormDialog.vue` | formularz punktu z wyborem współrzędnych |
| utwórz | `apps/admin/src/features/content/mapPoints/components/CoordinatePicker.vue` | mapa Leaflet do kliknięcia i ustawienia `lat/lng` |
| zmień | `packages/api-client/src/repositories/contentAdminRepo.ts` | `mapPoints.list/create/update/remove` |

**Jak to zrobić (kroki):**
1. `MapPointsView`: tabela punktów (nazwa, typ, współrzędne, kolejność, akcje) obok mapy z podglądem wszystkich punktów pielgrzymki.
2. `CoordinatePicker`: mapa z jednym markerem przeciągalnym; kliknięcie w mapę ustawia współrzędne; pola `lat`/`lng` aktualizują się dwukierunkowo; przycisk „Użyj mojej lokalizacji” korzysta z `useGeolocation` (F-17) wraz z obsługą odmowy uprawnień.
3. Pola punktu: `title`, `description`, `kind` (`stop | water | attraction | other`), `lat`, `lng`, `distanceMeters` (opcjonalna, liczba całkowita), `order`.
4. Walidacja: zakres współrzędnych, `title` wymagany, `distanceMeters` ≥ 0; ostrzeżenie, gdy punkt leży dalej niż 50 km od trasy pielgrzymki (możliwa pomyłka we współrzędnych).
5. Kolejność: `order` ustawiany ręcznie (pola liczbowe) lub automatycznie po odległości od startu; nie wprowadzaj przeciągania (drag & drop), dopóki nie ma realnej potrzeby.
6. Usunięcie punktu: potwierdzenie z nazwą; punkty zapisane przez pielgrzymów lokalnie (F-18) nie są tym dotknięte.
7. Każda operacja logowana w `access_logs` (`map_point.*`).

**Kontrakt / interfejsy:**
- `contentAdminRepo.mapPoints.list(pilgrimageId)`, `create(input)`, `update(id, patch)`, `remove(id)`.
- `interface MapPointInput { title: string; description: string; kind: 'stop' | 'water' | 'attraction' | 'other'; lat: number; lng: number; distanceMeters: number | null; order: number }`
- `data-testid`: `admin-mappoints-table`, `admin-mappoint-form`, `admin-mappoint-picker`, `admin-mappoint-row-<id>`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/content/__tests__/mapPoints.spec.ts`: (a) kliknięcie w mapę ustawia współrzędne w formularzu; (b) `lat = 200` jest odrzucane; (c) nowy punkt pojawia się w tabeli i w podglądzie mapy bez przeładowania.
- Test negatywny: usunięcie punktu wymaga potwierdzenia; anulowanie nie wysyła `DELETE`.
- Komenda: `npm run test -w @ordynariat/admin -- mapPoints`.

**Kryteria akceptacji:**
- [ ] Współrzędne można ustawić wyłącznie kliknięciem na mapie albo wpisaniem liczb mieszczących się w zakresie.
- [ ] Odległość jest liczbą (metry), nie sformatowanym tekstem.
- [ ] Nowy punkt jest widoczny u pielgrzyma na warstwie „Atrakcje” po odświeżeniu danych.
- [ ] Każda zmiana punktu jest w logu dostępu.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- mapPoints` → wklejony wynik.
- Zrzuty ekranu: tabela z mapą, wybór współrzędnych, widok u pielgrzyma.
- Wklejony payload punktu z polami liczbowymi.

**ADR:** wymaga nowego ADR-00XX: dostawca kafelków mapy i przetwarzanie danych lokalizacyjnych (wspólny z F-17) — panel używa tej samej biblioteki i tego samego dostawcy.
**Ryzyka / uwagi:** Panel mapy nie może wysyłać lokalizacji organizatora na serwer przy „Użyj mojej lokalizacji” — współrzędne trafiają wyłącznie do formularza punktu. Komponent mapy jest wspólny z F-17, ale nie duplikuj kodu: jeśli `CoordinatePicker` okaże się użyteczny także u pielgrzyma, przenieś go do `packages/ui`.

---

## E3-11 — Zarządzanie użytkownikami i nadawanie roli `admin`

**Cel:** administrator systemu widzi listę użytkowników, nadaje i odbiera rolę `admin`, zmienia adres e-mail uczestnika (jedyna ścieżka odzyskania dostępu) — a każda z tych operacji jest potwierdzana i logowana.

**Kontekst:** ADR-0003: rejestracja jest otwarta dla każdego, rola `admin` nadawana jest ręcznie, nie ma procedury odzyskiwania konta, a administrator może ręcznie zmienić adres e-mail uczestnika — to jedyna ścieżka (ADR-0003, konsekwencje negatywne). Bez tego ekranu nie ma jak nadać pierwszej roli poza panelem PocketBase `/_/`, który nie jest panelem organizatora (ADR-0002 pkt 6).

**Zależy od:** E3-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/users/views/UsersView.vue` | tabela użytkowników (server-side) |
| utwórz | `apps/admin/src/features/users/components/UserRoleDialog.vue` | nadanie i odebranie roli `admin` |
| utwórz | `apps/admin/src/features/users/components/UserEmailDialog.vue` | zmiana adresu e-mail z ostrzeżeniem |
| utwórz | `packages/api-client/src/repositories/usersAdminRepo.ts` | `list`, `setRole`, `changeEmail`, `disable` |

**Jak to zrobić (kroki):**
1. `UsersView`: kolumny e-mail (pełny — to ekran administracyjny), rola, data utworzenia, ostatnie logowanie, liczba zapisów; wyszukiwanie po adresie; paginacja serwerowa.
2. Nadanie roli: dialog z przepisaniem adresu e-mail użytkownika (ochrona przed pomyłką), zapis `role = 'admin'`, log `user.role.grant`.
3. Odebranie roli: dodatkowe ostrzeżenie, że użytkownik straci dostęp do panelu; blokada odebrania roli sobie samemu (ochrona przed zamknięciem sobie dostępu) — komunikat `admin.users.cannotRevokeSelf`.
4. Zmiana adresu e-mail: dialog z ostrzeżeniem „użytkownik loguje się kodem na ten adres; po zmianie kod trafi na nowy adres”, wymagane potwierdzenie i log `user.email.change` z maskowanymi wartościami (stary i nowy adres maskowane w logu — ADR-0010 pkt 9).
5. Wyłączenie konta (`disabled`): użytkownik nie może się zalogować; rekord uczestnika pozostaje do czasu realizacji żądania usunięcia (E3-14). Nie używaj tego do „usuwania” użytkowników.
6. Lista nie może ujawniać danych o zdrowiu ani PESEL — te pola nie występują w tym widoku.
7. Każda operacja wymaga uprawnienia `admin` po stronie API; UI nie decyduje o uprawnieniach (ADR-0007 pkt 6).

**Kontrakt / interfejsy:**
- `usersAdminRepo.list(query: TableQuery): Promise<Result<Paginated<AdminUser>>>`, `setRole(id, role: 'user' | 'admin')`, `changeEmail(id, email)`, `disable(id, disabled: boolean)`.
- `interface AdminUser { readonly id: string; readonly email: string; readonly role: 'user' | 'admin'; readonly createdAt: string; readonly lastLoginAt: string | null; readonly registrationsCount: number; readonly disabled: boolean }`
- `data-testid`: `admin-users-table`, `admin-user-row-<id>`, `admin-user-role-grant`, `admin-user-role-revoke`, `admin-user-email-change`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/users/__tests__/users.spec.ts`: (a) nadanie roli wymaga przepisania adresu i wysyła `PATCH` z rolą; (b) odebranie roli sobie samemu jest zablokowane w UI i nie wysyła żądania; (c) zmiana e-maila loguje akcję z maskowanymi adresami.
- Test negatywny: użytkownik z rolą `user` wywołujący endpoint listy użytkowników dostaje `403`, a UI pokazuje komunikat braku uprawnień.
- Komenda: `npm run test -w @ordynariat/admin -- users`.

**Kryteria akceptacji:**
- [ ] Pierwszą rolę `admin` można nadać wyłącznie z panelu (lub awaryjnie z `/_/`), a operacja jest w logu dostępu.
- [ ] Nie da się odebrać roli `admin` sobie samemu.
- [ ] Zmiana adresu e-mail jest jedyną operacją „odzyskania dostępu” i jest udokumentowana w przewodniku organizatora (N-07).
- [ ] Lista użytkowników nie zawiera danych o zdrowiu ani PESEL.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- users` → wklejony wynik.
- Zrzuty ekranu: tabela użytkowników, dialog nadania roli, ostrzeżenie o zmianie e-maila.
- Wklejone wpisy z `access_logs` dla `user.role.grant` i `user.email.change` (z maskowanymi adresami).

**ADR:** ADR-0003 (role, brak odzyskiwania hasła, ręczna zmiana e-maila), ADR-0010 pkt 9 (maskowanie danych w logach), ADR-0007 pkt 6 (obrona w głąb).
**Ryzyka / uwagi:** Operacje na rolach to zmiana uprawnień — wymagają potwierdzenia i logu; rozważ dodanie drugiego administratora, zanim panel trafi na produkcję (inaczej jeden błąd odcina dostęp do systemu).

---

## E3-12 — Log dostępu do listy uczestników i ekran statusu systemu

**Cel:** każde wejście na listę uczestników i każdy eksport jest rejestrowany po stronie serwera i widoczny w panelu; osobny ekran pokazuje stan systemu (wersja migracji, liczba rekordów, data ostatniego backupu, stan API).

**Kontekst:** ADR-0010 pkt 6 wymaga, żeby dostęp do listy uczestników był logowany (kto, kiedy, którą pielgrzymkę przeglądał), a logi przechowywane 12 miesięcy. Rejestracja musi powstać po stronie API — panel nie może być źródłem prawdy o własnym dostępie (użytkownik mógłby ją wyłączyć). Status systemu jest potrzebny, bo dziś nie ma żadnej obserwowalności: w prototypie `console.*` nie występuje ani razu (audyt poz. 18), a organizator nie ma jak sprawdzić, czy działa backup.

**Zależy od:** E3-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/accessLog/views/AccessLogView.vue` | tabela logów z filtrami |
| utwórz | `apps/admin/src/features/accessLog/stores/accessLogTable.ts` | stan tabeli logów |
| utwórz | `apps/admin/src/features/status/views/SystemStatusView.vue` | kafelki statusu systemu |
| utwórz | `apps/admin/src/features/status/components/StatusCard.vue` | pojedynczy kafelek (nazwa, wartość, stan) |
| utwórz | `packages/api-client/src/repositories/accessLogRepo.ts` | `list(query)`, `logClientEvent(action, pilgrimageId)` |
| utwórz | `packages/api-client/src/repositories/systemRepo.ts` | `status()` (wersja migracji, liczby rekordów, ostatni backup) |

**Jak to zrobić (kroki):**
1. Kontrakt logu: kolekcja `access_logs` z polami `actor` (relacja do użytkownika), `pilgrimage` (relacja), `action` (`participants.list`, `participant.view`, `participant.export`, `consents.view`, `user.role.grant`, `prayer.update` itd.), `occurred_at` (UTC), `ip_hash` (skrót adresu IP, nie pełny adres — ADR-0010, „Neutralne”), `user_agent` (skrócony), `record_count` (liczba rekordów w odpowiedzi, jeśli dotyczy).
2. Rejestracja po stronie serwera: hook PocketBase na żądanie listy kolekcji `participants` zapisuje wpis `participants.list` z identyfikatorem zalogowanego użytkownika i pielgrzymki z filtra. Panel NIE zapisuje tego zdarzenia sam (wyjątek: eksport, gdzie panel woła `logClientEvent('participant.export')`, ale API weryfikuje uprawnienie i uzupełnia wpis).
3. `AccessLogView`: kolumny czas (czas lokalny urządzenia, dane w UTC), użytkownik (adres maskowany), akcja, pielgrzymka, liczba rekordów; filtry: zakres dat, akcja, użytkownik; sortowanie malejąco po czasie; paginacja serwerowa. Widok tylko dla roli `admin`.
4. Retencja: informacja w nagłówku widoku „Logi przechowywane 12 miesięcy” (ADR-0010 pkt 6); czyszczenie starszych wpisów realizuje zadanie retencyjne (R-03), panel nie usuwa logów ręcznie.
5. `SystemStatusView`: kafelki — stan API (`/api/health`), wersja migracji, liczba pielgrzymek/uczestników, data i rozmiar ostatniego backupu, wolne miejsce na dysku (jeśli API je raportuje), wersja aplikacji panelu. Każdy kafelek ma stan: `ok`, `warning`, `error` z progiem opisanym w treści (np. wolne miejsce < 15% → `warning`).
6. Kafelki odświeżane co 60 s, z możliwością ręcznego odświeżenia; brak odświeżania w tle, gdy karta jest nieaktywna (`document.visibilityState`).
7. Log dostępu do logów: wejście na `/admin/log-dostepu` także zapisuje wpis `access_log.view` — inaczej log nie jest kompletny.
8. Nie pokazuj w logach pełnych adresów e-mail ani adresów IP — wyłącznie wartości maskowane i skróty (ADR-0010 pkt 9).

**Kontrakt / interfejsy:**
- `accessLogRepo.list(query: { page: number; perPage: number; from?: string; to?: string; action?: string; actorId?: string }): Promise<Result<Paginated<AccessLogEntry>>>`
- `interface AccessLogEntry { readonly id: string; readonly actorEmailMasked: string; readonly action: string; readonly pilgrimageId: string | null; readonly occurredAt: string; readonly recordCount: number | null }`
- `systemRepo.status(): Promise<Result<SystemStatus>>`; `interface SystemStatus { apiHealthy: boolean; migrationVersion: string; pilgrimagesCount: number; participantsCount: number; lastBackupAt: string | null; lastBackupSizeBytes: number | null; diskFreePercent: number | null; adminAppVersion: string }`
- `data-testid`: `admin-access-log-table`, `admin-access-log-filter-action`, `admin-status-card-<nazwa>`, `admin-status-refresh`.

**Testy (obowiązkowe):**
- `tests/integration/access-log/participants-list.spec.ts` (T-02, T-06): żądanie listy uczestników przez konto `admin` tworzy dokładnie jeden wpis `participants.list` z poprawnym `pilgrimage`; żądanie przez konto `user` kończy się `403` i NIE tworzy wpisu.
- `apps/admin/src/features/status/__tests__/status.spec.ts`: kafelek z wolnym miejscem 10% ma stan `warning`, a 30% — `ok`; brak danych o backupie pokazuje `error` z instrukcją.
- Test negatywny: próba wejścia na `/admin/log-dostepu` bez roli `admin` → brak żądania do `access_logs`.
- Komenda: `npm run test -w @ordynariat/admin -- status`, `npx vitest run -c vitest.integration.config.ts access-log`.

**Kryteria akceptacji:**
- [ ] Wejście na listę uczestników tworzy wpis w `access_logs` niezależnie od tego, czy panel działa (test na poziomie API).
- [ ] W logach nie ma pełnych adresów e-mail ani adresów IP.
- [ ] Ekran statusu pokazuje datę ostatniego backupu i alarmuje, gdy jej brak.
- [ ] Filtr po akcji i zakresie dat działa po stronie serwera.

**Dowód wykonania (wymagany w PR):**
- `npx vitest run -c vitest.integration.config.ts access-log` → wklejony wynik.
- Zrzuty ekranu: tabela logów z filtrem, ekran statusu z kafelkami.
- Wklejony rekord z `access_logs` i wynik `GET /api/health`.

**ADR:** ADR-0010 pkt 6 (logowanie dostępu, retencja logów), ADR-0009 (`/healthz` i monitoring), ADR-0002 pkt 4 (hooki PocketBase).
**Ryzyka / uwagi:** Logowanie po stronie klienta jest łatwe do pominięcia — jedynym wiarygodnym źródłem jest hook API. Ilość logów rośnie liniowo z liczbą wejść: dodaj indeks na `occurred_at` i `action` w migracji (E1).

---

## E3-13 — Eksport listy uczestników (CSV) z uprawnieniami i logowaniem

**Cel:** organizator eksportuje listę uczestników do pliku CSV zgodnego z Excelem — z wyborem kolumn, bez danych o zdrowiu domyślnie, z rejestracją eksportu w logu dostępu.

**Kontekst:** `README.md` §1 wymienia „listę uczestników danej pielgrzymki” jako podstawową funkcję panelu, a ADR-0010 pkt 2 nakazuje minimalizację: dane o zdrowiu są szczególną kategorią i nie mogą wyciekać przy okazji eksportu „wszystkiego”. Eksport CSV nie wymaga nowej zależności (własny kod poniżej 50 linii, standardowe API przeglądarki), natomiast XLSX wymaga biblioteki i ADR-a (AGENTS.md §7).

**Zależy od:** E3-04, E3-12

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/participants/export/toCsv.ts` | `toCsv(rows, columns): string` — cytowanie, separator, BOM |
| utwórz | `apps/admin/src/features/participants/export/downloadCsv.ts` | `downloadCsv(filename, csv): void` przez `Blob` |
| utwórz | `apps/admin/src/features/participants/components/ExportDialog.vue` | wybór kolumn, zakresu (wszyscy/zaznaczeni/filtr) i potwierdzenie |
| zmień | `apps/admin/src/features/participants/components/ParticipantsToolbar.vue` | przycisk „Eksport CSV” |
| zmień | `packages/api-client/src/repositories/participantsAdminRepo.ts` | `exportRows(query, columns)` — pobiera stronami po 500 rekordów |

**Jak to zrobić (kroki):**
1. `toCsv`: separator `;` (polski Excel), cudzysłów dla pól zawierających `;`, cudzysłów, znak nowej linii; podwojenie cudzysłowów w polach; BOM `﻿` na początku pliku (Excel poprawnie odczyta UTF-8).
2. Kolumny do wyboru: `firstName`, `lastName`, `group`, `status`, `phone`, `email`, `birthDate`, `shirtSize`, `emergencyContactName`, `emergencyContactPhone`, `createdAt`, `notes`. Domyślnie zaznaczone wszystkie POZA `notes` (notatki organizatora mogą zawierać dane wrażliwe).
3. Dane o zdrowiu (`healthNotes`) NIE są dostępne w eksporcie zbiorczym. Jeśli organizator naprawdę ich potrzebuje (np. dla służby medycznej), wymagane jest: (a) osobny przełącznik, (b) pole „cel eksportu” (tekst, minimum 10 znaków), (c) potwierdzenie w dialogu, (d) wpis w logu z celem eksportu i liczbą rekordów. Bez tych czterech elementów opcja pozostaje nieaktywna.
4. Zakres eksportu: wszyscy uczestnicy pielgrzymki, zaznaczone wiersze albo bieżący filtr — informacja o liczbie rekordów w dialogu przed pobraniem.
5. Pobieranie danych stronami po 500 rekordów (SQLite, ADR-0002), z paskiem postępu; przy błędzie w połowie eksportu plik NIE jest pobierany, tylko pokazywany komunikat (brak „częściowego” pliku, który wygląda na kompletny).
6. Nazwa pliku: `uczestnicy-<slug-pielgrzymki>-RRRR-MM-DD.csv`.
7. Po eksporcie wywołaj `logClientEvent('participant.export', pilgrimageId)` z liczbą rekordów i (jeśli dotyczy) celem eksportu — API weryfikuje uprawnienie i zapisuje wpis (kontrakt E3-12).
8. Nie zapisuj wyeksportowanych danych w cache, w `localStorage` ani w logach konsoli.

**Kontrakt / interfejsy:**
- `toCsv(rows: ReadonlyArray<Record<string, string | number | null>>, columns: ReadonlyArray<{ key: string; label: string }>): string`
- `downloadCsv(filename: string, csv: string): void`
- `participantsAdminRepo.exportRows(query: TableQuery, columns: string[]): Promise<Result<Record<string, string | number | null>[]>>` — stronicowane pobieranie po stronie repozytorium.
- `interface ExportRequest { scope: 'all' | 'selected' | 'filtered'; columns: string[]; includeHealthData: boolean; purpose?: string }`
- `data-testid`: `admin-export-open`, `admin-export-columns`, `admin-export-health-toggle`, `admin-export-purpose`, `admin-export-confirm`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/participants/__tests__/toCsv.spec.ts`: (a) pole z `;` i cudzysłowem jest poprawnie cytowane; (b) plik zaczyna się od BOM; (c) nagłówki pochodzą z etykiet kolumn, a nie z kluczy technicznych.
- `apps/admin/src/features/participants/__tests__/export.spec.ts`: (a) domyślny eksport nie zawiera `healthNotes` (asercja na brak kolumny w pliku); (b) włączenie danych o zdrowiu bez celu eksportu pozostawia przycisk nieaktywny; (c) eksport 1200 rekordów wykonuje trzy żądania i wywołuje `logClientEvent` dokładnie raz.
- Test negatywny: błąd API przy drugiej stronie → brak pobrania pliku, widoczny komunikat błędu.
- Komenda: `npm run test -w @ordynariat/admin -- export`.

**Kryteria akceptacji:**
- [ ] Plik otwiera się w Excelu z polskimi znakami i rozdzielonymi kolumnami.
- [ ] Domyślny eksport nie zawiera danych o zdrowiu ani notatek organizatora.
- [ ] Eksport danych o zdrowiu wymaga celu i jest logowany razem z nim.
- [ ] Eksport nie tworzy pliku częściowego przy błędzie.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- export` → wklejony wynik.
- Zrzut ekranu otwartego w Excelu pliku CSV z polskimi znakami (dane fikcyjne z `example.com`).
- Wklejony wpis z `access_logs` o akcji `participant.export` z liczbą rekordów.

**ADR:** ADR-0010 pkt 2 i 9 (minimalizacja, brak danych wrażliwych w eksporcie domyślnym), ADR-0004 (dialog Vuetify). Eksport XLSX wymaga nowego ADR-00XX: biblioteka do zapisu plików XLSX — do czasu jego zatwierdzenia dostarczamy CSV.
**Ryzyka / uwagi:** Wyeksportowany plik trafia na dysk organizatora i wychodzi poza system — poinformuj o tym w dialogu. Nie twórz pliku XLSX „ręcznie” bez biblioteki: format OOXML wymaga ZIP-a i wielu plików XML, co jest źródłem błędów i długu.

---

## E3-14 — Obsługa zgód RODO i żądań usunięcia danych z panelu

**Cel:** organizator widzi rejestr zgód dla każdego uczestnika i prowadzi wnioski o usunięcie danych: odnotowuje żądanie, pilnuje terminu 30 dni, wykonuje twarde usunięcie z potwierdzeniem i widzi anonimowe statystyki po usunięciu.

**Kontekst:** ADR-0010 pkt 3 wymaga rejestrowania zgód z datą, wersją treści i skrótem IP; pkt 5 — realizacji praw użytkownika, przy czym wniosek obsługuje administrator z panelu, a brak odpowiedzi w 30 dni jest błędem procesu; pkt 4 — retencji 12 miesięcy. Formularz zapisu (F-10) zbiera zgody, a `Moje konto` (F-11) pozwala użytkownikowi złożyć żądanie usunięcia — panel musi mieć drugą stronę tego procesu, inaczej prawo do usunięcia nie jest realizowane.

**Zależy od:** E3-05, F-10

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/admin/src/features/gdpr/views/ConsentsView.vue` | rejestr zgód z filtrami |
| utwórz | `apps/admin/src/features/gdpr/views/DataRequestsView.vue` | wnioski o usunięcie z licznikiem dni |
| utwórz | `apps/admin/src/features/gdpr/components/DeleteParticipantDialog.vue` | potwierdzenie twardego usunięcia |
| utwórz | `apps/admin/src/features/gdpr/components/ConsentExportButton.vue` | eksport rejestru zgód do CSV (patrz E3-13) |
| utwórz | `packages/api-client/src/repositories/consentsAdminRepo.ts` | `list`, `exportRows`, `requestDeletion`, `executeDeletion` |

**Jak to zrobić (kroki):**
1. `ConsentsView`: kolumny uczestnik (nazwisko i imię), typ zgody (`processing`, `health_data`, `photo`, `other`), wersja treści, data akceptacji (UTC, prezentowana lokalnie), źródło (`web`, `paper` — zgody papierowe wprowadzane ręcznie przez organizatora); filtry: typ zgody, wersja treści, zakres dat, uczestnik.
2. Wprowadzanie zgody papierowej: formularz dodający wpis z `source = 'paper'`, datą podpisania i imieniem osoby przyjmującej zgody; walidacja wymaga wszystkich pól.
3. `DataRequestsView`: lista uczestników z polem `deletionRequestedAt`; kolumna „dni do terminu” liczona od daty żądania (30 dni — ADR-0010 pkt 5); wyróżnienie wierszy po 20 dniach i po terminie; filtry: aktywne, zrealizowane, po terminie.
4. Realizacja usunięcia: `DeleteParticipantDialog` wymaga przepisania nazwiska uczestnika i zaznaczenia oświadczenia „Rozumiem, że operacja jest nieodwracalna”; po potwierdzeniu `executeDeletion(id)` usuwa rekord uczestnika, jego zgody i konto użytkownika, zachowując wyłącznie anonimowe statystyki (liczby, bez identyfikatorów).
5. Kopia bezpieczeństwa przed usunięciem: dialog informuje, że dane pozostają w backupach do 12 miesięcy i nie są z nich usuwane pojedynczo (ADR-0010 pkt 7) — to informacja dla organizatora, nie wymówka: rekord w bazie produkcyjnej musi zniknąć.
6. Po usunięciu pokaż potwierdzenie z identyfikatorem operacji i zapisz wpis `participant.delete` w logu dostępu (bez danych osobowych w treści wpisu).
7. Eksport rejestru zgód: CSV według `toCsv` z E3-13; eksport logowany jako `consents.export`.
8. Retencja: wyświetl informację, kiedy mija 12 miesięcy od zakończenia pielgrzymki (na podstawie `endDate`) i kiedy zadanie retencyjne (R-03) usunie dane; nie dodawaj ręcznego „przedłużania” retencji — organizator może ją skrócić, nie wydłużyć (ADR-0010 pkt 4).
9. Nie pokazuj w tym widoku danych o zdrowiu — rejestr zgód zawiera wyłącznie metadane zgody.

**Kontrakt / interfejsy:**
- `consentsAdminRepo.list(query: { pilgrimageId: string; type?: ConsentType; version?: string; from?: string; to?: string; page: number; perPage: number }): Promise<Result<Paginated<ConsentEntry>>>`
- `interface ConsentEntry { readonly id: string; readonly participantId: string; readonly participantName: string; readonly type: 'processing' | 'health_data' | 'photo' | 'other'; readonly textVersion: string; readonly acceptedAt: string; readonly source: 'web' | 'paper'; readonly acceptedByEmailMasked: string | null }`
- `consentsAdminRepo.requestDeletion(participantId, note)`, `executeDeletion(participantId, confirmationName)`, `listDeletionRequests(pilgrimageId)`.
- `data-testid`: `admin-consents-table`, `admin-consents-export`, `admin-requests-table`, `admin-request-days-left-<id>`, `admin-delete-participant`, `admin-delete-confirm`.

**Testy (obowiązkowe):**
- `apps/admin/src/features/gdpr/__tests__/deletion.spec.ts` (wstrzykiwany zegar): (a) żądanie sprzed 31 dni ma status „po terminie”; (b) usunięcie bez przepisania nazwiska jest niemożliwe (0 żądań); (c) po usunięciu rekord uczestnika i jego zgody nie istnieją, a statystyki pokazują liczbę bez identyfikatora.
- Test negatywny: próba eksportu rejestru zgód bez roli `admin` → `403`, brak pliku.
- Test RODO: w eksporcie rejestru zgód nie ma kolumny z danymi o zdrowiu ani numerem PESEL.
- Komenda: `npm run test -w @ordynariat/admin -- deletion`.

**Kryteria akceptacji:**
- [ ] Każde żądanie usunięcia ma widoczny termin 30 dni i wyróżnienie po jego przekroczeniu.
- [ ] Usunięcie jest nieodwracalne, potwierdzone przepisaniem nazwiska i zapisane w logu (bez danych osobowych).
- [ ] Zgody papierowe da się wprowadzić ręcznie i mają oznaczone źródło.
- [ ] Rejestr zgód można wyeksportować, a eksport jest logowany.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/admin -- deletion` → wklejony wynik.
- Zrzuty ekranu: rejestr zgód, lista wniosków z licznikiem dni, dialog usunięcia.
- Wklejony wpis z `access_logs` o akcji `participant.delete` (bez danych osobowych).

**ADR:** ADR-0010 pkt 3, 4, 5 i 6 (zgody, retencja, prawa użytkownika, logowanie dostępu).
**Ryzyka / uwagi:** Twarde usunięcie danych osobowych to operacja nieodwracalna — AGENTS.md §13 pkt 2 wymaga zgody człowieka, jeśli miałaby być wykonana masowo lub na produkcji. Termin 30 dni liczony jest od daty zgłoszenia, nie od daty zauważenia wniosku — dlatego licznik musi być widoczny od pierwszego dnia.

