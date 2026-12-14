# ADR-0065: Obraz budowania web/admin na `node:24-alpine` (LTS)

- **Status:** Zatwierdzony
- **Data:** 2026-12-07
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** PR #410, `infra/docker/web.Dockerfile`, `infra/docker/admin.Dockerfile`, `.github/workflows/security.yml`, [ADR-0009](0009-cicd-github-actions.md) pkt 5, [ADR-0058](0058-latka-cross-spawn-w-obrazie-node.md)

## Kontekst

Dependabot zaproponował podbicie etapu `node-base` z `node:22-alpine` na
`node:25-alpine`. Node 25 to wydanie nieparzyste (bez LTS, krótkie wsparcie),
a `AGENTS.md` § 7 wymaga Node `>=22` **LTS**. ADR-0009 pkt 5 i ADR-0058 opisują
etap budowania na `node:22-alpine`.

## Decyzja

1. Etap `node-base` obrazów web i admin używa `node:24-alpine` (aktualna linia LTS).
2. Pin `npm install -g npm@11.21.3` z ADR-0058 zostaje bez zmian.
3. `security.yml` dalej skanuje zbudowany etap `node-base`, nie surowy obraz upstream.
4. `.nvmrc`, `engines` i `NODE_VERSION` w CI zostają na 22 (zakres `>=22` obejmuje 24).

Ta decyzja zastępuje wzmiankę o `node:22-alpine` w ADR-0009 pkt 5 i ADR-0058 pkt 1
w części dotyczącej wersji obrazu; reszta tych ADR obowiązuje.

## Konsekwencje

- Pozytywne: obraz budowania zostaje na linii LTS; zgodność z `AGENTS.md` § 7.
- Negatywne: CI testuje kod na Node 22, a obraz buduje na Node 24. Ryzyko
  rozbieżności ogranicza `docker build` web/admin w CI.
- Cofnięcie: powrót do `node:22-alpine` w obu Dockerfile'ach i teście
  `tests/unit/ci/dockerfiles.test.mjs`.

## Rozważone alternatywy

- **`node:25-alpine`** — odrzucone: brak LTS (`AGENTS.md` § 7).
- **Pozostanie na `node:22-alpine`** — odrzucone: 24 to bieżąca linia LTS
  z dłuższym wsparciem; podbicie robimy teraz, w jednym kroku.
