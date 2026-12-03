# ADR-0059: Łatka `cross-spawn` w obrazie node (etap budowania)

- **Status:** Zatwierdzony
- **Data:** 2026-12-03
- **Decydenci:** właściciel produktu
- **Dotyczy:** `infra/docker/web.Dockerfile`, `infra/docker/admin.Dockerfile`, `.github/workflows/security.yml`
- **Realizuje:** ADR-0009 pkt 5 (przypięte obrazy bazowe) i pkt 7 (skan Trivy); wzorzec z ADR-0043

## Kontekst

CI blokuje każdą podatność `CRITICAL` (`docs/architecture/podatnosci.md`).
Obraz `node:22-alpine` (Node 22.23.5, npm 10.9.9) zawiera w katalogu npm
`cross-spawn 7.0.6`, objęty **CVE-2026-137199** (poprawki: 7.1.0, 6.0.7).
Linia npm 10 (do 10.9.11) nadal dołącza podatną wersję. Upstream nie wydał
nowszego obrazu. npm 11 nie dołącza już `cross-spawn`.

Polityka repo zabrania wyjątków dla `CRITICAL`, więc naprawiamy obraz.

## Decyzja

1. Obrazy web/admin dostają etap `node-base`: przypięty `node:22-alpine`
   plus `npm install -g npm@11.21.3` (wersja przypięta dokładnie).
2. Etap `build` obu Dockerfile'i buduje się `FROM node-base`.
3. `security.yml` nie skanuje surowego `node:22-alpine`, tylko buduje
   `--target node-base` i skanuje tę warstwę (job `node-build`).

## Konsekwencje

- Pozytywne: krytyczna podatność znika z etapu budowania i z bramki CI.
- Negatywne: pin npm trzeba podnosić ręcznie; etap `build` używa npm 11,
  a nie npm z obrazu upstream. Obraz bazowy przypięty tagiem, nie digestem.
- Ryzyko: npm 11 vs 10 przy `npm ci` — zachowanie lockfile v3 jest zgodne;
  weryfikuje to `docker build` w CI. Cofnięcie: usunięcie etapu `node-base`.

## Rozważone alternatywy

- **Wyjątek w rejestrze podatności** — odrzucone: polityka nie dopuszcza
  wyjątków dla `CRITICAL`.
- **npm 10.9.11** — odrzucone: nadal zawiera `cross-spawn 7.0.6`.
- **Nadpisanie `cross-spawn` w katalogu npm** — odrzucone: ingerencja
  w wewnętrzne pliki npm, trudna do utrzymania.
- **Oczekiwanie na nowy obraz upstream** — odrzucone: blokuje CI bez terminu.
