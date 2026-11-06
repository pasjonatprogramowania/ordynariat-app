# ADR-0031: Cel przycisku „Nawiguj" — natywne aplikacje map

- **Status:** Zatwierdzony
- **Data:** 2026-11-06
- **Dotyczy:** `apps/web/src/utils/navigation.ts`, `apps/web/src/views/MapView.vue`, `apps/web/src/views/EventView.vue`, `apps/web/src/views/SavedPointsView.vue`
- **Uszczegóławia:** [ADR-0013](0013-dostawca-kafelkow-mapy.md) § 7 (zewnętrzne wywołanie inicjowane przez użytkownika)

## Kontekst

Przycisk „Nawiguj" (zakładka Mapa: lista atrakcji, popupy punktów i wydarzeń,
ekran wydarzenia, zapisane punkty) prowadził do
`https://www.openstreetmap.org/directions?to=…`. Ten adres otwiera **stronę**
OpenStreetMap w przeglądarce, a nie nawigację. Użytkownicy (w większości
30–70 lat, na telefonie) oczekują, że przycisk otworzy mapy, których używają
na co dzień — na Androidzie Mapy Google (lub inną wybraną aplikację), na iOS
Mapy Apple. Podkład mapy (kafelki OSM, ADR-0013) **nie jest** przedmiotem tej
decyzji i pozostaje bez zmian.

## Decyzja

„Nawiguj" buduje cel funkcją `buildNavigationUrl` według platformy
(wykrywanie po `navigator.userAgent`):

| Platforma | Cel | Zachowanie |
| --- | --- | --- |
| iOS (iPhone/iPad/iPod) | `https://maps.apple.com/?daddr=…` | otwiera natywną aplikację Apple Maps; w przeglądarce działa jako zwykła strona |
| Android | `geo:lat,lng?q=lat,lng(etykieta)` | systemowy wybór aplikacji (np. Mapy Google) |
| Reszta (desktop) | `https://www.google.com/maps/dir/?api=1&destination=…` | fallback, bo `geo:` na desktopie nic nie robi |

Zasady dodatkowe:

1. Etykieta punktu (nazwa atrakcji/miejsca) jest kodowana w linku (`encodeURIComponent` / `URLSearchParams`).
2. `target="_blank"` stawiamy wyłącznie linkom `http(s)`; schematy natywne (`geo:`) bez `target` — w przeciwnym razie intent na Androidzie może nie zadziałać.
3. Niepoprawne współrzędne rzucają błąd zamiast budować martwy link (ten sam wzorzec co `buildGoogleCalendarUrl`).
4. Współrzędne użytkownika (geolokalizacja) nadal **nigdy nie opuszczają urządzenia** (ADR-0013 § 5). Po kliknięciu do dostawcy map trafiają wyłącznie współrzędne **celu** i nazwa punktu — jawne, świadome wywołanie użytkownika, ten sam wzorzec co ADR-0013 § 7 i eksport iCal (rejestr RODO, wiersz 8).

## Konsekwencje

### Pozytywne

- Przycisk robi to, czego oczekuje użytkownik telefonu: otwiera nawigację, nie stronę internetową.
- Brak nowych zależności, kluczy API i kont — `geo:` i linki `https` nie wymagają niczyjego SDK.
- Jedno miejsce prawdy: wszystkie cztery ekrany korzystają z `buildNavigationUrl`.

### Negatywne / koszty

- **Transfer po kliknięciu do podmiotu spoza EOG** (Apple USA, Google USA): adres IP i współrzędne celu. To transfer inicjowany przez użytkownika, analogiczny do iCal — ale tak jak w ADR-0013 § 6 ostateczna ocena dopuszczalności należy do administratora danych; rejestr RODO (§ 2, wiersz 12) to odnotowuje.
- Wykrywanie platformy po User-Agencie nie jest doskonałe (np. iPad w trybie desktopowym zgłasza się jako Mac) — w najgorszym razie użytkownik dostaje działający fallback Google Maps, nie martwy link.

### Neutralne

- Podkład mapy, atrybucja i polityka kafelków bez zmian (ADR-0013 w mocy poza § 7).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **Status quo: OSM directions** | Otwiera stronę, nie nawigację — to źródło zgłoszenia. |
| **Zawsze Google Maps (web)** | Na iOS nie otworzy Apple Maps; gorszy UX dla połowy telefonów. |
| **Google Maps JS API / SDK** | Klucz API, konto rozliczeniowe i transfer lokalizacji w tle do podmiotu spoza EOG — odrzucone już w ADR-0013. |
| **Schematy natywne `maps://` / `google.navigation:`** | Martwe na desktopie; para `https` + `geo:` pokrywa wszystkie platformy bez rozwidleń w kodzie. |

## Powiązane

- [ADR-0013](0013-dostawca-kafelkow-mapy.md) — podkład mapy, § 7 uszczegółowiony niniejszym ADR-em
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — transfer poza EOG, rejestr czynności
- [`docs/architecture/rodo.md`](../architecture/rodo.md) § 2 (wiersz 12 — nawigacja) i § 9
