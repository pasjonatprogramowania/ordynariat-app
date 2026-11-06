# S-10 — Łańcuch dostaw: tag w deploy, Trivy po push, akcje na tagach

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** infra, ci
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `infra`, `ci`, `P1`

## Problem

1. Workflow deploy przekazuje nazwę tagu do treści polecenia SSH w
   apostrofach: `... deploy.sh '${{ steps.vars.outputs.tag }}'`. Tag Git może
   zawierać `'`, `;`, `$()`, `|` — zamknięcie apostrofu daje RCE na serwerze
   produkcyjnym. `deploy.sh:93` wstawia tag do `sed` bez walidacji, więc `|`/`&`
   może dopisać linię do `.env`.
2. `release.yml` robi `docker/build-push-action` z `push: true` **przed**
   skanem Trivy; podatny obraz już jest w rejestrze, a deploy startuje
   równolegle.
3. Akcje są pinowane tagami (`@v4`, `@0.28.0`), nie SHA; `trivy-action` jest
   stary. Przejęcie akcji = zapis do ghcr i kradzież tokenu.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `.github/workflows/deploy.yml:48-52,67,79` | interpolacja tagu do SSH |
| `infra/scripts/deploy.sh:93` | `sed` z tagiem |
| `.github/workflows/release.yml:56-78` | push przed Trivy |
| `.github/workflows/security.yml:94-101` | Trivy tylko dla `alpine:3.22` |
| wszystkie `uses:` | tagi zamiast SHA |

**Pewność:** potwierdzone (wzorzec); zysk zależy od uprawnień do tagów.

## Zakres

- [ ] Walidować tag regexem `^v[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?$|^sha-[0-9a-f]{7,40}$` przed użyciem.
- [ ] Przekazywać tag przez env (`TAG=... ./deploy.sh`), nie przez interpolację
      do polecenia; w `deploy.sh` użyć `awk`/`printf`, nie `sed` z tagiem.
- [ ] Release: build z `load: true`, skan Trivy, dopiero potem push; deploy
      czeka na wynik skanu.
- [ ] Pinować wszystkie akcje do SHA (Dependabot może aktualizować).
- [ ] Ujednolicić wersję Trivy; dodać realne obrazy do macierzy.
- [ ] Dodać `concurrency` i wymóg zielonego CI dla tagu (PR-14).
- [ ] Test: tag z `'`/`;` jest odrzucany.

## Kryteria akceptacji

- [ ] Nie da się wstrzyknąć polecenia przez tag.
- [ ] Obraz nie trafia do rejestru przed pozytywnym skanem.
- [ ] Wszystkie akcje na SHA.
- [ ] Deploy nie startuje bez zielonego CI.

## Ryzyka

- Pinowanie SHA utrudnia aktualizacje; Dependabot musi je podnosić.
- Zmiana kolejności release wydłuży build.
