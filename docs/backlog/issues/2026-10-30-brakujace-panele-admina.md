# Brakujące panele panelu organizatora (do utworzenia na GitHubie)

> **Status:** szkice gotowe, NIE utworzono jeszcze issues na GitHubie.
> Zgodnie z AGENTS.md § 3 każda operacja na GitHubie wymaga wyraźnej zgody człowieka.
> Po akceptacji utwórz issues poleceniem z sekcji „Polecenia”.

## Cel

Panel organizatora ma działające: pielgrzymki, plan (dni + wydarzenia), punkty mapy
i ustawienia. Pozostałe pozycje menu prowadzą do `ModulePlaceholderView`.
Poniżej zakres każdego brakującego panelu, kryteria akceptacji i szkic treści issue.

## 1. Panel „Grupy”

**Tytuł:** `feat(admin): panel grup pielgrzymki (CRUD)`
**Etykiety:** `admin`, `feature`, `Z-12`
**Zakres:** lista grup aktywnej pielgrzymki, dodawanie/edycja/usuwanie
(`name`, `leader_name`, `leader_phone`, `color`, `capacity`, `sort_order`),
walidacja unikalnej nazwy w pielgrzymce, `ListSkeleton` i `EmptyState`.
**Kryteria:** operacje przez `repos.groups.create/update/remove`; po zapisie odświeżenie
listy; testy helperów; brak danych osobowych w logach.

## 2. Panel „Pieśni”

**Tytuł:** `feat(admin): panel pieśni (CRUD + teksty i akordy)`
**Etykiety:** `admin`, `feature`, `content`
**Zakres:** lista pieśni, formularz `title`, `slug`, `author`, `category`, `tags`,
linie `{text, chords}`, `sort_order`, `is_published`; podgląd diagramów chwytów.
**Kryteria:** edytor linii z walidacją pustych wierszy; zapis przez `repos.songs`;
testy mapowania formularza; brak `v-html`.

## 3. Panel „Modlitwy”

**Tytuł:** `feat(admin): panel modlitw (CRUD)`
**Etykiety:** `admin`, `feature`, `content`
**Zakres:** lista, formularz `title`, `slug`, `category`, `subtitle`, `body`,
`sort_order`, `is_published`; podgląd tekstu jako plain text.
**Kryteria:** `repos.prayers`; walidacja długości; testy; brak `v-html`.

## 4. Panel „Użytkownicy”

**Tytuł:** `feat(admin): panel użytkowników (role, dostęp)`
**Etykiety:** `admin`, `feature`, `security`
**Zakres:** lista użytkowników z maskowanym e-mailem, zmiana roli `user/admin`,
blokada dostępu, wyszukiwanie; akcje wymagają potwierdzenia.
**Kryteria:** brak pełnych e-maili w tabeli; operacja przez dedykowane repo/API;
test reguł dostępu; wpis w logu dostępu.

## 5. Panel „RODO (Zgody)”

**Tytuł:** `feat(admin): panel zgód RODO`
**Etykiety:** `admin`, `feature`, `rodo`
**Zakres:** lista zgód uczestników (processing/health/image), wersja klauzuli,
data i źródło; eksport tylko na żądanie, z potwierdzeniem.
**Kryteria:** brak danych wrażliwych w logach; test negatywny dostępu; zgodność
z `docs/architecture/rodo.md`.

## 6. Panel „Log dostępu”

**Tytuł:** `feat(admin): panel logu dostępu`
**Etykiety:** `admin`, `feature`, `security`
**Zakres:** lista wpisów (data, użytkownik, akcja, pielgrzymka), filtry i eksport;
brak możliwości edycji/usuwania wpisów.
**Kryteria:** paginacja serwerowa; maskowanie IP/e-maili; testy filtrów.

## 7. Panel „Status”

**Tytuł:** `feat(admin): panel statusu systemu`
**Etykiety:** `admin`, `feature`, `ops`
**Zakres:** wersja API, stan bazy, liczba pielgrzymek/uczestników, ostatni backup,
ostatnie błędy; odświeżanie co 30 s.
**Kryteria:** endpoint tylko dla admina; brak sekretów; skeleton podczas ładowania.

## Polecenia (po zgodzie)

```bash
gh issue create --title "feat(admin): panel grup pielgrzymki (CRUD)" --body-file docs/backlog/issues/2026-10-30-brakujace-panele-admina.md
# ...powtórz dla pozostałych tytułów, dzieląc treść na osobne pliki lub sekcje
```

> Rekomendacja: rozdzielić ten plik na 7 osobnych plików `issue-grupy.md`,
> `issue-piesni.md` itd. przed utworzeniem issues, żeby każdy `--body-file`
> zawierał tylko jedno zadanie.
