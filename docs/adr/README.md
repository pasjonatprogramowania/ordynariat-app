# Architecture Decision Records (ADR)

Katalog decyzji architektonicznych projektu **Ordynariat App**. Każda decyzja, która
zmienia sposób łączenia komponentów, kontrakty między modułami, wybór technologii lub
sposób wdrożenia, **musi** mieć tutaj swój plik.

## Po co to jest

Repozytorium będzie rozwijane przez wiele osób (i agentów AI) w różnym czasie.
Bez zapisanego uzasadnienia kolejna osoba „poprawi" decyzję, nie wiedząc, jakie
ograniczenia ją wymusiły — i wprowadzi regresję, której nikt nie zauważy.

ADR odpowiada na trzy pytania: **co postanowiliśmy**, **dlaczego** i **co odrzuciliśmy**.
Nie odpowiada na pytanie „jak to zaimplementować" — od tego są issues i dokumentacja.

## Zasady

1. **Jeden ADR = jedna decyzja.** Jeśli w jednym dokumencie są dwie niezależne decyzje, to są to dwa ADR-y.
2. **Numeracja ciągła**, czterocyfrowa: `0001`, `0002`, ... Numerów nie zwalnia się po odrzuceniu.
3. **ADR zatwierdzonego nie edytuje się.** Zmiana decyzji = nowy ADR + status `Zastąpiony przez ADR-XXXX` w starym.
4. **ADR powstaje PRZED kodem**, nie po. Wyjątek: ADR opisujący stan zastany (jak `0002`) — wtedy w statusie wpisz datę i `Zatwierdzony`.
5. **Każdy ADR musi mieć sekcję „Rozważone alternatywy".** ADR bez odrzuconych opcji to nie ADR, tylko notatka.
6. **Kto pisze kod, ten pisze ADR** — nie ma osobnej roli „architekta".
7. Nowy ADR zgłasza się w tym samym Pull Requeście co implementacja, ale jako **osobny commit** (`docs(adr): ...`).

## Kiedy ADR jest obowiązkowy

- Wybór lub zmiana biblioteki/frameworku/usługi (nawet „drobnej" — np. biblioteki do dat).
- Zmiana modelu danych, nazw kolekcji, kształtu API.
- Zmiana sposobu uwierzytelniania, autoryzacji, przechowywania sekretów.
- Zmiana struktury katalogów, podziału na paczki, sposobu budowania.
- Zmiana strategii testowania, wdrożenia, backupu.
- Wszelkie odstępstwo od ustaleń z tego katalogu (świadomy dług techniczny).

## Kiedy ADR nie jest potrzebny

- Poprawka błędu, która nie zmienia kontraktów.
- Refaktoryzacja wewnątrz jednego pliku bez zmiany API.
- Dodanie testu, poprawa literówki, aktualizacja treści (pieśni, modlitwy).
- Zmiana stylów wizualnych w ramach istniejącego motywu (od tego jest `packages/ui`).

## Indeks

| Nr | Tytuł | Status | Data |
| --- | --- | --- | --- |
| [0000](0000-szablon.md) | Szablon ADR | — | — |
| [0001](0001-monorepo-npm-workspaces.md) | Monorepo na npm workspaces | Zatwierdzony | 2026-10-11 |
| [0002](0002-backend-pocketbase.md) | PocketBase jako backend i baza danych | Zatwierdzony | 2026-10-11 |
| [0003](0003-auth-email-otp.md) | Logowanie kodem jednorazowym (OTP) na e-mail, bez haseł | Zatwierdzony | 2026-10-11 |
| [0004](0004-ui-framework-vuetify.md) | Vuetify jako biblioteka komponentów UI | Zatwierdzony | 2026-10-11 |
| [0005](0005-pwa-offline-first.md) | PWA offline-first ze strategią stale-while-revalidate | Zatwierdzony | 2026-10-11 |
| [0006](0006-strategia-testow.md) | Piramida testów i narzędzia | Zatwierdzony | 2026-10-11 |
| [0007](0007-routing-history-mode.md) | Routing w trybie history (nie hash) i dwa frontendy | Zatwierdzony | 2026-10-11 |
| [0008](0008-wielojezycznosc.md) | Wielojęzyczność: tylko polski w v1, i18n przygotowane | Zatwierdzony | 2026-10-11 |
| [0009](0009-cicd-github-actions.md) | CI/CD na GitHub Actions i wdrożenie przez Docker Compose | Zatwierdzony | 2026-10-11 |
| [0010](0010-lokalizacja-bezpieczenstwo-danych.md) | Przechowywanie danych, backupy i RODO | Zatwierdzony | 2026-10-11 |
| [0011](0011-pocketbase-0-40-ustalenia.md) | Ustalenia implementacyjne PocketBase 0.40.5 (korekta ADR-0002/0003/0009) | Zatwierdzony | 2026-10-11 |
| [0012](0012-powiadomienia-push.md) | Powiadomienia push o zmianie planu pielgrzymki | Zatwierdzony | 2026-10-22 |
| [0013](0013-dostawca-kafelkow-mapy.md) | Dostawca kafelków mapy i renderowanie mapy | Zatwierdzony | 2026-10-22 |
| [0014](0014-kontrakt-warstwy-danych.md) | Kontrakt warstwy danych (`packages/shared` + `packages/api-client`) | Zatwierdzony | 2026-10-22 |
| [0015](0015-quasar-zamiast-vuetify.md) | Quasar zamiast Vuetify jako warstwa UI | Zatwierdzony | 2026-10-22 |
| [0016](0016-lokalne-fonty-i-ikony.md) | Lokalne hostowanie fontów i ikon (bez Google Fonts) | Zatwierdzony | 2026-10-25 |
| [0017](0017-kolejka-offline-natywny-indexeddb.md) | Kolejka zapisów offline na natywnym IndexedDB | Zatwierdzony | 2026-10-25 |
| [0018](0018-srodowisko-staging.md) | Środowisko staging na tym samym serwerze co produkcja | Zatwierdzony | 2026-10-25 |

## Jak dodać ADR

```bash
# 1. Skopiuj szablon
cp docs/adr/0000-szablon.md docs/adr/0011-moj-temat.md

# 2. Uzupełnij wszystkie sekcje (bez TBD!)
# 3. Dodaj wiersz do tabeli "Indeks" powyżej
# 4. Sprawdź, czy nie ma już ADR-a o tym samym numerze
ls docs/adr/

# 5. Commit
git add docs/adr/
git commit -m "docs(adr): 0011 moj temat"
```

## Powiązane

- Zasady pracy agentów: [`AGENTS.md`](../../AGENTS.md)
- Zasady pracy ludzi: [`CONTRIBUTING.md`](../../CONTRIBUTING.md)
- Opis architektury: [`docs/architecture/`](../architecture/README.md)
