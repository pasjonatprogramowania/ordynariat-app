# Obrazy Docker — co, skąd i którym tagiem wdrażać (D-12)

> Publikuje je workflow `release.yml` przy tagu `v*`.
> Serwer pobiera obrazy z rejestru (`docker compose pull`) — nie buduje na miejscu.

## Tabela obrazów

| Obraz                                                   | Dockerfile                      | Zawartość                                                                                                                                                                                                    | Tagi                          |
| ------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `ghcr.io/pasjonatprogramowania/ordynariat-api`          | `apps/api/Dockerfile`           | PocketBase 0.40.5 (binarka weryfikowana SHA256) + migracje + hooki; `docker-entrypoint.sh`: superuser → `migrate up` → `serve`                                                                               | `latest`, `sha-<7>`, `vX.Y.Z` |
| `ghcr.io/pasjonatprogramowania/ordynariat-web`          | `infra/docker/web.Dockerfile`   | Aplikacja pielgrzyma (Vite build → nginx non-root); `VITE_PB_URL` wstrzykiwane w czasie budowy                                                                                                               | `latest`, `sha-<7>`, `vX.Y.Z` |
| `ghcr.io/pasjonatprogramowania/ordynariat-admin`        | `infra/docker/admin.Dockerfile` | Panel organizatora (Vite build z `base /admin/` → nginx non-root, serwowany z podkatalogu `admin`)                                                                                                           | `latest`, `sha-<7>`, `vX.Y.Z` |
| `ghcr.io/pasjonatprogramowania/ordynariat-push-worker`  | `apps/push-worker/Dockerfile`   | Worker powiadomień push (`node:22-alpine` pinowany digestem, `npm ci`); konto `push_worker` bez superuprawnień                                                                                               | `latest`, `sha-<7>`, `vX.Y.Z` |
| `ghcr.io/pasjonatprogramowania/ordynariat-media-worker` | `apps/media-worker/Dockerfile`  | Konwersja nagrań do AAC m4a (`node:22-alpine` pinowany digestem, ffmpeg z apk, bez zależności npm); konto `media_worker`. Licencja ffmpeg: GPLv3, nota i źródła w `THIRD_PARTY_NOTICES.md` obrazu (ADR-0065) | `latest`, `sha-<7>`, `vX.Y.Z` |

## Kiedy używać którego tagu

| Tag                           | Kiedy                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `vX.Y.Z` (np. `v1.2.0`)       | **Produkcja** — jedyny tag do wdrożeń produkcyjnych (`IMAGE_TAG` w `.env`); do niego wraca rollback                |
| `sha-<7>` (np. `sha-abcdef1`) | Testy na stagingu, powiązanie obrazu z commitem; dopuszczalny w `.env` na stagingu                                 |
| `latest`                      | Tylko szybki podgląd i staging — **produkcja nigdy nie używa `latest`** (nie wiadomo, do czego wrócić w rollbacku) |

## Jak zweryfikować

```bash
# Czy dana wersja istnieje w rejestrze (tego samego sprawdzenia używa rollback.sh):
docker manifest inspect ghcr.io/pasjonatprogramowania/ordynariat-api:v1.2.0
docker manifest inspect ghcr.io/pasjonatprogramowania/ordynariat-web:v1.2.0
docker manifest inspect ghcr.io/pasjonatprogramowania/ordynariat-admin:v1.2.0
docker manifest inspect ghcr.io/pasjonatprogramowania/ordynariat-push-worker:v1.2.0

# Pobranie bez dostępu do kodu (test integralności D-12):
docker pull ghcr.io/pasjonatprogramowania/ordynariat-api:sha-abcdef1
```

## Uwagi

- Produkcja nie używa `latest` — `deploy.sh` wdraża wyłącznie tag przekazany
  wprost (`vX.Y.Z` albo `sha-*`).
- Obrazy nie zawierają sekretów (ADR-0010); skan `trivy` w `release.yml`
  blokuje publikację przy podatnościach HIGH/CRITICAL.
- Stare wersje czyści `cleanup-images.yml` (limit 10 wersji, `latest` pomijany).
