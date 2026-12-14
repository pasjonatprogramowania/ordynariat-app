# ADR-0036: Gotowość produkcyjna — funkcjonalność i operacje

- **Status:** Zatwierdzony
- **Data:** 2026-11-06
- **Decydenci:** właściciel produktu, zespół wdrożeniowy
- **Dotyczy:** `apps/web`, `apps/admin`, `infra/`, `.github/workflows/`, `docs/architecture/`, [ADR-0009](0009-cicd-github-actions.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0033](0033-android-audit.md), [ADR-0035](0035-audyt-bezpieczenstwa.md)

## Kontekst

Równolegle z audytem bezpieczeństwa (ADR-0035) przeprowadziliśmy audyt
gotowości produkcyjnej w dwóch obszarach:

1. **Funkcjonalność** — ścieżki pielgrzyma i organizatora, stany ładowania,
   błędy, offline, dostępność, sensowność ekranów.
2. **Operacje** — CI/CD, wdrożenie, backup/restore, monitoring, rollback,
   dokumentacja, proces release Androida.

Audyty były read-only. Korzystały z kodu, testów, dokumentacji i bezpiecznych
lokalnych GET-ów; nie uruchamiały buildów ani nie logowały się przez OTP.

Wynik: **aplikacja nie jest gotowa do produkcji**. Dwie ścieżki krytyczne są
zablokowane funkcjonalnie (zapis na pielgrzymkę, nawigacja panelu admina), a
trzy blokery operacyjne dotyczą backupu, restore i publikacji obrazu
`push-worker`.

## Decyzja

Przyjmujemy, że **produkcja jest zablokowana do zamknięcia issue PR-01..PR-14**
z `docs/backlog/issues/2026-11-06-production-readiness/`. Priorytety:

1. **PR-01, PR-02** — blokery funkcjonalne (zapis, panel admina).
2. **PR-12, PR-13** — blokery operacyjne (restore, push-worker) i bramki
   wdrożenia.
3. **PR-03..PR-11** — wysokie/średnie luki funkcjonalne i UX.
4. **PR-14** — drobne operacyjne (monitoring 5xx, cleanup tagów, env staging).

Zasady:

1. **Funkcja bez wejścia w UI nie istnieje.** Zapis na pielgrzymkę musi mieć
   widoczne CTA, działać dla zalogowanego użytkownika i wiązać rekord z
   `user`; panel admina nie może mieć wyłączonych tras do modułów, które są
   potrzebne do pracy.
2. **Stany muszą rozróżniać ładowanie, błąd i brak danych.** „Plan nie został
   opublikowany” nie może oznaczać „brak sieci”; usuwanie nie może być ciche.
3. **Offline musi startować z cache.** Po restarcie bez sieci aplikacja ma
   wczytać zapisaną pielgrzymkę i plan (nawet przeterminowany, oznaczony jako
   stale), a nie kończyć na pustej liście.
4. **Nawigacja i auth są spójne.** Guardy tras i `redirect` po logowaniu muszą
   być wspólne, a nie per widok.
5. **Wdrożenie z czystego repo musi być wykonalne.** Backup, restore,
   push-worker, `docker login`, zależności hosta i cron/systemd są częścią
   produktu, nie „ręczną wiedzą operatora”.
6. **Bramka jakości obejmuje DR.** Testy backup/restore/monitoring muszą być
   uruchamiane w CI, a smoke produkcyjny nie może mutować bazy ani zależeć od
   SMTP.
7. **Android ma proces release** (podpis, `versionCode`, CI, wyłączenie
   cleartext) — bez tego nie ma dystrybucji.

## Znaleziska i przypisane issue

| ID | Severity | Obszar | Znalezisko | Issue |
| --- | --- | --- | --- | --- |
| PR-01 | BLOCKER | Zapis | Brak CTA do `/zapis`; gość nie zna pielgrzymki; zalogowany zapis bez `user` → 403; rekord nie trafia do konta | [PR-01](../backlog/issues/2026-11-06-production-readiness/PR-01-zapis-na-pielgrzymke.md) |
| PR-02 | BLOCKER | Admin | Pozycje menu Pielgrzymki/Użytkownicy/RODO/Log/Status są `disable`; brak drogi do przypisania konta | [PR-02](../backlog/issues/2026-11-06-production-readiness/PR-02-nawigacja-admina.md) |
| PR-03 | HIGH | Admin | Zmiana kontekstu pielgrzymki nie przeładowuje uczestników; edycja trafia do starej pielgrzymki | [PR-03](../backlog/issues/2026-11-06-production-readiness/PR-03-kontekst-pielgrzymki.md) |
| PR-04 | HIGH | Konto | Formularz kontaktowy startuje pusty i nadpisuje zapisane dane pustymi polami | [PR-04](../backlog/issues/2026-11-06-production-readiness/PR-04-formularz-konta.md) |
| PR-05 | HIGH | Admin | Pieśni/modlitwy: tylko pierwsze 200 rekordów, filtrowanie lokalne, brak serwerowej paginacji | [PR-05](../backlog/issues/2026-11-06-production-readiness/PR-05-paginacja-tresci.md) |
| PR-06 | HIGH | Mapa | Po reloadzie/deep-linku mapa pozostaje pusta, bo `onMounted` kończy się przed `session.restore()` | [PR-06](../backlog/issues/2026-11-06-production-readiness/PR-06-mapa-po-reloadzie.md) |
| PR-07 | HIGH | Offline | Start bez sieci nie wczytuje zapisanej pielgrzymki; plan wygasa po 6 h i nie jest serwowany jako stale | [PR-07](../backlog/issues/2026-11-06-production-readiness/PR-07-offline-start.md) |
| PR-08 | HIGH | Auth | Brak guardów tras i `redirect` po logowaniu; gość widzi „Brak danych” zamiast bramki | [PR-08](../backlog/issues/2026-11-06-production-readiness/PR-08-guardy-auth.md) |
| PR-09 | HIGH | RODO | Eksport danych, wycofanie zgód i usunięcie konta nie są samoobsługowe w UI „Moje konto” — realizowane są na wniosek obsługiwany przez administratora/organizatora (decyzja: brak self-service w UI) | [PR-09](../backlog/issues/2026-11-06-production-readiness/PR-09-rodo-samoobsluga.md) |
| PR-10 | HIGH | A11y | Test axe jest `skip`; serious/critical na każdej trasie; zagnieżdżony `QPage` i tryb ciemny | [PR-10](../backlog/issues/2026-11-06-production-readiness/PR-10-dostepnosc.md) |
| PR-11 | MEDIUM | UX | Zapisane punkty bez dodawania/undo, fałszywy sukces zgłoszenia pieśni, plan bez rozróżnienia stanów, usunięcie wydarzenia bez potwierdzenia, słabe E2E | [PR-11](../backlog/issues/2026-11-06-production-readiness/PR-11-stany-i-ux.md) |
| PR-12 | BLOCKER | DR | Restore nie trafia do nazwanego wolumenu `pb_data`; brak `chown 1000`; runbook nie zatrzymuje API | [PR-12](../backlog/issues/2026-11-06-production-readiness/PR-12-restore-wolumen.md) |
| PR-13 | BLOCKER | Deploy | `push-worker` nie jest publikowany, compose buduje go na produkcji; deploy z czystego hosta nie działa | [PR-13](../backlog/issues/2026-11-06-production-readiness/PR-13-push-worker-deploy.md) |
| PR-14 | HIGH | Release | Deploy bez bramki CI/concurrency, Trivy po push, rollback bez kontroli migracji, brak offsite/cron/monitoringu, smoke mutuje OTP, Android bez procesu release | [PR-14](../backlog/issues/2026-11-06-production-readiness/PR-14-bramki-release.md) |

### Co działa

- Logowanie OTP i konta demo, cooldown, limity, odtwarzanie stanu po
  odświeżeniu.
- Publiczny śpiewnik/modlitwy: 2607 pieśni i 7286 modlitw, serwerowa
  paginacja i wyszukiwanie.
- Plan, wydarzenia, kalendarz, dokumenty, aktualności, kontakty (poza
  `PlanView` i mapą) mają sensowne stany.
- Panel uczestników: filtry, sortowanie, zapis stanu w URL, eksport CSV,
  obsługa 409.
- CRUD treści, kontekst pielgrzymki, publikacja planu, guardy admina, log
  dostępu w API.
- PWA: precache shella, NetworkFirst dla treści publicznych, NetworkOnly dla
  danych osobowych, budżety wydajności.
- Compose produkcyjny: tylko Caddy publikuje porty, healthchecki, limity
  pamięci, rotacja logów; Caddy blokuje wewnętrzne endpointy.
- Backup/restore/rollback mają testy i skrypty; problemy dotyczą wykonania
  (wolumen, szyfrowanie, publikacja obrazu), nie braku kodu.

## Konsekwencje

### Pozytywne

- Mamy konkretną listę blokad przed produkcją, z scenariuszami użytkownika i
  operacyjnymi.
- Rozdzielamy „funkcja nie istnieje” od „funkcja istnieje, ale jest
  wyłączona” (PR-02), co pozwala szybko odblokować panel.
- Wiadomo, że problemy offline/mapy to nie „brak internetu”, tylko kolejność
  inicjalizacji i cache.

### Negatywne / koszty

- Naprawa zapisu i panelu to zmiany w UI, API i testach E2E; nie da się tego
  zrobić jednym commitem.
- Restore/backup/offsite wymagają zmian w infrastrukturze i testów na czystym
  hoście.
- Bramki release (CI, Trivy przed push, Android signing) wydłużą proces
  wydania.
- Część znalezisk to dług UX (a11y, stany), który trzeba zaplanować, a nie
  „przy okazji”.

### Neutralne

- Część funkcji jest świadomie odroczona (saved points, FCM, EN); audyt
  wskazuje tylko te, które są obiecane w UI/dokumentacji.
- Android release jest osobnym procesem; ADR-0032/0033 już opisują
  ograniczenia.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wypuścić z zapisem „przez organizatora” | Nowy pielgrzym nie ma jak się zapisać; to podstawowa funkcja produktu. |
| Zostawić panel admina z wyłączonym menu i szkolić operatorów z URL-i | Kruche, nieczytelne i nie do utrzymania; trasy już istnieją. |
| Zmniejszyć zakres produkcji (tylko odczyt planu) | Nie spełnia celu produktu (zapis, panel, RODO). |
| Zignorować offline, bo „appka i tak działa online” | ADR-0005 i ADR-0032 obiecują offline; użytkownicy są w terenie bez zasięgu. |
| Ręczne backupy/restore poza repo | Niepowtarzalne i nieaudytowalne; runbook musi działać z czystego repo. |
| Poczekać z Androidem do po webie | Dopuszczalne jako kolejność, ale nadal wymaga procesu release; nie usprawiedliwia braku. |

## Powiązane

- [ADR-0009](0009-cicd-github-actions.md) — CI/CD.
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — backup/restore.
- [ADR-0033](0033-android-audit.md) — audyt Android/Cordova.
- [ADR-0035](0035-audyt-bezpieczenstwa.md) — audyt bezpieczeństwa.
- Issues: [`docs/backlog/issues/2026-11-06-production-readiness/`](../backlog/issues/2026-11-06-production-readiness/README.md).
