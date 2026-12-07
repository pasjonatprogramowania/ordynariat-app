# Obraz procesu konwersji nagrań do AAC m4a (ADR-0065). Node (runtime) + ffmpeg z apk.
# Base przypięty digestem jak w push-worker (S-08/PR-13); aktualizacja = świadoma zmiana tego pliku.
FROM node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202

# ffmpeg wykonuje konwersję (koder AAC wbudowany w pakiet). Bez zależności npm.
RUN apk add --no-cache ffmpeg

WORKDIR /app
COPY src/ ./src/
# Nota licencyjna GPLv3 dla ffmpeg (ADR-0065) - wymagana przy publikacji obrazu.
COPY THIRD_PARTY_NOTICES.md ./THIRD_PARTY_NOTICES.md

# Nie root (AGENTS.md § 5: minimalne uprawnienia procesu z sekretami).
USER node

CMD ["node", "src/index.mjs"]
