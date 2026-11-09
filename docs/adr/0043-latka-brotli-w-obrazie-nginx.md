# ADR-0043: Łatka bezpieczeństwa `brotli-libs` w obrazie nginx

- **Status:** Zatwierdzony
- **Data:** 2026-11-09
- **Decydenci:** właściciel produktu
- **Dotyczy:** `infra/docker/web.Dockerfile`, `infra/docker/admin.Dockerfile`, `.github/workflows/security.yml`
- **Realizuje:** ADR-0009 pkt 5 (przypięte obrazy bazowe) i pkt 7 (skan Trivy)

## Kontekst

CI skanuje obrazy bazowe Trivy i blokuje każdą podatność `CRITICAL`
(`docs/architecture/podatnosci.md`). Obraz `nginxinc/nginx-unprivileged:1.31.7-alpine`
z 19.10.2026 zawiera `brotli-libs 1.2.0-r1`, objęty **CVE-2026-111497**
(out-of-bounds write w dekoderze Brotli). Poprawka `1.2.1-r0` jest już w repo
Alpine v3.24, ale upstream nie przebudował obrazu — nowszego tagu nie ma.

Polityka repo zabrania wyjątków dla podatności krytycznych, więc trzeba
naprawić obraz, a nie wyciszyć skan.

## Decyzja

1. Obrazy web/admin dostają etap `nginx-base`, który startuje z przypiętego
   `nginxinc/nginx-unprivileged:1.31.7-alpine` i **jawnie instaluje przypiętą
   wersję** `brotli-libs=1.2.1-r0` (bez `apk upgrade` całej bazy).
2. Etap `runtime` obu Dockerfile'i buduje się `FROM nginx-base`.
3. `security.yml` nie skanuje już surowego obrazu upstream (zawiera znaną
   krytyczną podatność), tylko buduje `--target nginx-base` i skanuje tę
   warstwę — dokładnie tę, którą dostają wdrożone obrazy.

## Konsekwencje

- Pozytywne: krytyczna podatność znika z wdrożenia i z bramki CI; skan
  obejmuje realnie wdrażaną warstwę.
- Negatywne: pin `brotli-libs` trzeba podnosić ręcznie przy kolejnych
  poprawkach Alpine; obraz bazowy pozostaje przypięty tagiem, a nie digestem.
- Ryzyko: gdy upstream przebuduje obraz z nowszą wersją pakietu, nasz pin
  `=1.2.1-r0` nadal wygrywa — usunięcie etapu `nginx-base` to osobna zmiana.

## Rozważone alternatywy

- **Wyjątek w rejestrze podatności** — odrzucone: polityka nie dopuszcza
  wyjątków dla `CRITICAL`.
- **`apk upgrade` całej bazy** — odrzucone: nieprzewidywalny zestaw pakietów
  w obrazie produkcyjnym.
- **Oczekiwanie na nowy tag upstream** — odrzucone: blokuje CI bez terminu.
- **Skanowanie zbudowanego obrazu aplikacji** — odrzucone: wymaga pełnego
  buildu Vite w jobie bezpieczeństwa; etap `nginx-base` jest tani i wystarcza.
