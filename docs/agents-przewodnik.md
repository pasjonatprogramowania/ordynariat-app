# Przewodnik dla agenta AI i osoby nadzorującej

> **W razie sprzeczności obowiązuje [AGENTS.md](../AGENTS.md).**
> Ten dokument nie powtarza zasad — przy każdej zasadzie podaje numer sekcji
> i link do [AGENTS.md](../AGENTS.md). Czytaj go jako instrukcję postępowania,
> a rozstrzygnięcia szukaj w dokumencie nadrzędnym.

Przewodnik jest dla agenta wykonującego zadanie oraz dla człowieka, który to
zadanie zleca i sprawdza wynik. Nie wymienia żadnych produktów ani usług —
dotyczy każdego agenta i każdego nadzorującego na tych samych zasadach.

Powiązane lektury: [CONTRIBUTING.md](../CONTRIBUTING.md),
[docs/architecture/README.md](architecture/README.md),
[model-danych.md](architecture/model-danych.md),
[epik E9](backlog/epiki/E9-dokumentacja-onboarding.md).

## 1. Zanim zaczniesz

Czytaj w tej kolejności (szczegóły: `AGENTS.md` § 2.2):

1. Decyzje w [ADR-ach](adr/README.md) — sprawdź, czy Twój obszar ma rozstrzygnięcie.
2. [docs/architecture/README.md](architecture/README.md) — jak system jest złożony.
3. [model-danych.md](architecture/model-danych.md), rozdziały o kolekcjach i regułach.
4. Zadanie z backlogu — jego kroki i kryteria akceptacji.
5. Kod, który będziesz zmieniać, razem z jego testami.

Nazw kolekcji, pól i punktów końcowych nie zgaduj. Zweryfikuj je w
[migracjach](../apps/api/migrations) oraz w
[kliencie API](../packages/api-client), zanim napiszesz pierwszą linijkę.

## 2. Jak wygląda zadanie, które da się wykonać

Zlecenie nadające się do realizacji ma pięć elementów:
identyfikator zadania, listę plików do zmiany, kryteria akceptacji,
wymagany dowód oraz listę plików i obszarów, których nie ruszasz.

Dobry przykład:

> Zadanie N-09 z [epiku E9](backlog/epiki/E9-dokumentacja-onboarding.md).
> Pliki: `docs/agents-przewodnik.md`, `scripts/check-agents-docs.mjs`,
> `tests/unit/docs/check-agents-docs.spec.ts`.
> Kryteria: przewodnik ma osiem sekcji, skrypt zwraca 0 na poprawnym wejściu.
> Dowód: wklej wynik `node scripts/check-agents-docs.mjs` oraz
> `npm run test:unit`. Nie zmieniaj `AGENTS.md` ani `CONTRIBUTING.md`.

Zły przykład 1 — zbyt ogólny:

> Popraw dokumentację onboardingową.

Brakuje identyfikatora, zakresu plików i kryteriów. Agent zgaduje, które pliki
ruszyć, i zwykle przerabia za dużo albo nie to, co trzeba. Praca idzie do kosza.

Zły przykład 2 — konflikt zakresów:

> Zadania A i B jednocześnie edytują `docs/architecture/README.md`,
> oba bez wiedzy o drugim.

Efekt to nadpisane zmiany i ręczne scalanie. Dwa zadania na jednym pliku
zatrzymują pracę — najpierw podział zakresów, potem pisanie (patrz sekcja 3).

## 3. Zakres zapisu i praca równoległa

- Jedno zadanie ma jednego właściciela każdego pliku z własnej listy.
- Przy pracy równoległej najpierw uzgodnijcie podział plików, potem piszcie.
- Przed edycją przeczytaj cały plik, który zmieniasz (wymóg z `AGENTS.md` § 2.2).
- Gdy plik zmienił się pod Tobą: przeczytaj go ponownie i nałóż swoją zmianę
  na nową treść. Nie nadpisuj cudzej pracy.
- Dwa zadania dotykają tego samego pliku — zatrzymaj się i zapytaj człowieka
  o podział (zatrzymanie jest dobre, patrz `AGENTS.md` § 13).

## 4. Dowód zamiast zapewnienia

Podstawa: `AGENTS.md` § 2.3. Raport końcowy ma pięć części:

1. Wykonane polecenia.
2. Fragment ich wyniku (nie opis wyniku).
3. Listę plików z jednozdaniowym opisem zmiany.
4. Pytania, których nie udało się rozstrzygnąć.
5. Ryzyka i rzeczy niezweryfikowane.

Dobry raport:

> Uruchomiłem `node scripts/check-icons.mjs` — wynik: `OK icon-192.png 192x192`
> (pełny wynik poniżej). Zmieniłem `scripts/check-icons.mjs` — dopisałem
> komunikat o wymiarach. Nie ustaliłem, kto zatwierdza ikony maskowalne.
> Nie uruchomiłem buildu PWA, bo wymaga artefaktów z innego zadania.

Zły raport:

> Dokumentację poprawiono, wszystko działa jak należy.

To zapewnienie bez dowodu — nie da się go sprawdzić.

W raporcie nie używaj sformułowań z listy zakazanej (`AGENTS.md` § 2.3):

- „powinno działać"
- „prawdopodobnie przechodzi"
- „testy powinny być zielone"
- „zaimplementowano zgodnie z wymaganiami" (bez dowodu)

## 5. Operacje na GitHubie

Podstawa: `AGENTS.md` § 3. Rozróżnienie w formie listy kontrolnej
(operacje z dopiskiem [tylko człowiek] wykonuje człowiek):

Bez zgody wolno (przykłady):

- tworzyć i przełączać lokalne gałęzie (`git switch -c nazw` — lokalnie),
- zapisywać lokalne commity (`git add`, `git commit` — lokalnie),
- uruchamiać `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`,
- czytać zdalne repozytorium (`git fetch` — tylko odczyt) [tylko człowiek].

Bez jednorazowej zgody nie wolno (przykłady, [tylko człowiek]):

- `git push` w żadnej postaci,
- `gh pr create`, `gh pr edit`, `gh pr merge`, `gh pr close`,
- `gh issue create`, `gh issue edit`, `gh issue close`,
- `docker push`, `npm publish`,
- zmiany ustawień repozytorium i zdalnych referencji.

Przed prośbą o zgodę przedstaw człowiekowi ten blok (`AGENTS.md` § 3.3):

```text
ZAMIERZAM WYKONAĆ OPERACJĘ NA GITHUBIE — proszę o zgodę.

Operacja:   git push -u origin feat/auth-otp
Repozytorium: github.com/pasjonatprogramowania/ordynariat-app (PRIVATE)
Gałąź:      feat/auth-otp -> origin/feat/auth-otp
Commity do wypchnięcia: 4
  - a1b2c3d feat(auth): add OTP request endpoint
  - ...
Zmienione pliki (podsumowanie): 12 plików, +480 / -95
Testy:      npm run test -> 47 passed (wklej fragment wyniku)
Ryzyko:     brak zmian w danych; nowa zależność: vue-i18n
Czego NIE obejmuje ta zgoda: utworzenia PR-a, pushu na master, tagu.
```

Zasada: po zgodzie wykonujesz dokładnie tę jedną operację (`AGENTS.md` § 3.3).
Zgoda na push nie obejmuje utworzenia PR-a ani tagu.

## 6. Czego agent nie robi

Podstawy: `AGENTS.md` § 2.1, § 2.4, § 5, § 6, § 7, § 8.2, § 10.1.

- Nie wymyśla nazw kolekcji — zgody trzyma w polach `participants`
  (osobna kolekcja `consents` nie istnieje), co sprawdza w migracjach.
- Nie pisze kodu przed decyzją — zmiana architektury zaczyna się od ADR-a,
  nigdy od commita z implementacją (`AGENTS.md` § 10.1).
- Nie edytuje zatwierdzonych ADR-ów — zmiana decyzji to nowy ADR.
- Nie dodaje zależności bez odpowiedzi na trzy pytania z `AGENTS.md` § 7
  (czy da się bez niej, jaki koszt, kto utrzyma).
- Nie zostawia komentarza odroczenia bez numeru — jedyna forma to
  `// ponytail: <co odroczone> — <dlaczego> — issue #123` (`AGENTS.md` § 2.4).
- Nie wpisuje prawdziwych danych do seedów, testów ani zrzutów ekranu —
  tylko fikcyjne dane w domenie `example.com` (`AGENTS.md` § 5).
- Nie maskuje pełnych adresów w logach wprost — stosuje skrót w stylu
  cenzurowania środkowej części adresu (`AGENTS.md` § 5).
- Nie wyłącza reguł dostępu na czas testów — taki test jest błędny.
- Nie omija typów przez rzutowanie na dowolny typ (`AGENTS.md` § 8.2).
- Nie tworzy plików w katalogu głównym repo bez uzasadnienia (`AGENTS.md` § 6).

## 7. Przekazanie pracy

Kończąc zadanie, zostaw pakiet, który da się zweryfikować bez pytań:

1. Lista plików utworzonych i zmienionych.
2. Wykonane polecenia wraz z fragmentami wyników
   (np. `node scripts/check-agents-docs.mjs`, `npm run test:unit`).
3. Pytania bez rozstrzygnięcia — z numerami zadań lub issues, których dotyczą.
4. Propozycje nowych zadań zamiast cichego poszerzania zakresu.
5. Uwagi o dokumentach, które po drodze okazały się nieaktualne, z linkiem
   do pliku i opisem rozjazdu.

## 8. Budżet kontekstu

- Przed zmianą w danych przeczytaj rozdział o kolekcjach w
  [model-danych.md](architecture/model-danych.md) — nie cały dokument.
- Nie wklejaj całych plików do rozmowy, jeśli wystarczy wskazany fragment.
- Duże zadanie dziel na kroki; ustalenia zapisuj w pliku zadania, nie w czacie.
- Weryfikuj po każdym kroku: `npm run lint`, `npm run typecheck`,
  `npm run test`, `npm run build` — pełna bramka z `AGENTS.md` § 9.
  Testy dokumentacyjne uruchamiaj przez `npm run test:unit`.
