# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Pielgrzym**: osoba nietechniczna, 30–70 lat, na telefonie, często w terenie bez zasięgu. Chce zobaczyć plan, modlitwy, śpiewnik, mapę, zapisać się i zalogować bez haseł.
- **Organizator**: prowadzi kilka pielgrzymek równocześnie. Edytuje treści, uczestników, grupy i czat; pracuje głównie na komputerze, ale też z telefonu.

## Product Purpose

Ordynariat App organizuje pielgrzymki Ordynariatu Polowego Wojska Polskiego. Aplikacja pielgrzyma (`apps/web`) daje plan dnia, modlitwy, śpiewnik, mapę, zapis, konto i czat. Panel organizatora (`apps/admin`) zarządza tymi danymi. Sukces to pielgrzym, który bez instrukcji znajdzie to, czego potrzebuje, także offline, oraz organizator, który nie pomyli pielgrzymek.

## Positioning

Narzędzie jednej instytucji, zbudowane pod jej rytuał: offline-first, logowanie kodem OTP z e-maila, wiele pielgrzymek naraz z zawsze widocznym kontekstem. Ogólny komunikator ani system eventowy nie spełnia wszystkich trzech naraz.

## Operating Context

- Użycie w terenie: słońce, zmęczenie, jedna ręka, brak zasięgu. UI nigdy nie czeka na sieć, pokazuje cache.
- Logowanie wyłącznie kodem OTP na e-mail. Brak haseł, resetu hasła i rejestracji z hasłem.
- 99% ruchu to telefony (360×640, 390×844), także tryb ciemny.
- Stack: Vue 3 + Quasar 2, PocketBase, PWA (Workbox), Android przez Cordova (gałąź `feat/android-cordova`).

## Capabilities and Constraints

- Wiele pielgrzymek równocześnie; kontekst pielgrzymki widoczny zawsze.
- Kategorie punktów mapy: parking, sklepy, restauracja, punkty, atrakcje, nocleg, sanktuarium, miasto, start, inne.
- Budżet: initial JS < 250 kB gzip, LCP < 2,5 s na 4G, każde HTTP z timeoutem 3 s.
- Język UI: polski. Kod po angielsku (AGENTS.md § 2.5).
- Dane testowe tylko fikcyjne (`example.com`); żadnych danych osobowych w repo.

## Brand Commitments

- Tożsamość instytucjonalna Ordynariatu: granat-szary `#34474D`, krój Poppins, powściągliwy, poważny ton. Szczegóły wizualne w DESIGN.md.
- Nie kopiować chronionych logotypów i zdjęć z portalu instytucjonalnego.

## Evidence on Hand

- Referencja wizualna portalu: `docs/reference/design-ordynariat-portal.md`.
- Decyzje: `docs/adr/` (m.in. ADR-0015 motyw Quasara), architektura: `docs/architecture/README.md`.
- Audyt wizualny: `.impeccable/audit/` (lokalny, nie w repo).
- Brak: zdjęć i logotypu na własnej licencji; nie wymyślać.

## Product Principles

1. **Jedna akcja na ekran.** Literalne etykiety, widoczny stan, wyjście Wstecz/Zamknij.
2. **Offline to norma.** Stan zbuforowany pokazujemy od razu, błąd sieci nazywamy wprost.
3. **Kontekst przed edycją.** Organizator zawsze widzi, której pielgrzymki dotyczy zmiana.
4. **Telefon pierwszy.** Dotyk 44×44 px, tekst min. 16 px, bezpieczny obszar, brak poziomego scrolla.
5. **Bezpieczeństwo bez tarcia.** OTP zamiast haseł; zero sekretów i danych osobowych w repo i logach.

## Accessibility & Inclusion

- Użytkownicy 30–70 lat: duże cele dotykowe, czytelny kontrast, jasne komunikaty błędów.
- Wymagany jawny fokus klawiatury (WCAG 2.4.7), `prefers-reduced-motion`, tryb ciemny z osobno zmierzonym kontrastem.
