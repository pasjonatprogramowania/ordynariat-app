# ADR-0166: Aktualizacja pakietów systemowych przy budowaniu obrazów

- **Status:** Proponowany
- **Data:** 2027-01-02
- **Decydenci:** właściciel produktu
- **Dotyczy:** `apps/*/Dockerfile`, `infra/docker/*.Dockerfile`, `.github/workflows/security.yml`,
  `.github/dependabot.yml`, wersja PocketBase
- **Zmienia:** [ADR-0043](0043-latka-brotli-w-obrazie-nginx.md) pkt 1 (jeden przypięty pakiet zamiast
  `apk upgrade`); reszta ADR-0043 obowiązuje

## Kontekst

Obrazy bazowe są przypięte digestem, a ich wydawcy nie przebudowują ich po każdej poprawce Alpine.
Pakiety w obrazie starzeją się więc mimo gotowych poprawek w repozytorium Alpine. ADR-0043 łatał
jeden pakiet naraz i tylko w obrazach web i admin.

Skan w CI nie obejmował zbudowanych obrazów API, `push-worker` i `media-worker` ani obrazu Icecast.

## Decyzja

1. Każdy etap, który trafia na serwer, wykonuje `apk upgrade --no-cache`. Obrazy bazowe zostają
   przypięte digestem. Znika ręczny pin `brotli-libs`.
2. Workery nie mają w obrazie npm, corepack ani yarn: w czasie działania uruchamiają tylko `node`.
3. `security.yml` buduje i skanuje obrazy API, `push-worker` i `media-worker`, a obraz Icecast
   skanuje w macierzy `images`. Próg bez zmian: blokuje `CRITICAL` z dostępną poprawką.
4. Dependabot pilnuje też obrazów bazowych obu workerów.
5. PocketBase 0.40.5 → 0.40.6 (wydanie poprawkowe tej samej linii, ADR-0002 i ADR-0011 obowiązują).

## Konsekwencje

- Pozytywne: poprawki Alpine trafiają do obrazu przy budowaniu, bez ręcznych pinów.
- Negatywne: dwa budowania tego samego commita mogą dać różne wersje pakietów. Wdrażany obraz jest
  niezmienny, a rollback wraca do gotowego obrazu, nie do nowego budowania.
- Ryzyko: warstwa z pamięci podręcznej Dockera nie pobierze nowszych pakietów. Świeży obraz
  wymaga `docker compose build --no-cache` albo nowego digestu bazy.
- `.env` na serwerze nadpisuje `PB_VERSION` i `PB_SHA256`, więc przy wdrożeniu trzeba zmienić obie
  wartości na te z `.env.example`.

## Rozważone alternatywy

- **Piny pojedynczych pakietów** (ADR-0043) — odrzucone: kilkanaście pinów w każdym obrazie, a Alpine
  usuwa stare wersje z repozytorium, więc pin z czasem psuje budowanie.
- **Czekanie na nowe obrazy bazowe** — odrzucone: nginx i Alpine nie mają dziś nowszego digestu.
- **Obrazy distroless** — odrzucone: większa zmiana, a API potrzebuje powłoki i `wget`.
