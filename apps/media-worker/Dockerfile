# Obraz procesu konwersji nagrań do AAC m4a (ADR-0069). Node (runtime) + ffmpeg z apk.
# Base przypięty digestem jak w push-worker (S-08/PR-13); aktualizacja = świadoma zmiana tego pliku.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# ffmpeg wykonuje konwersję (koder AAC wbudowany w pakiet). Bez zależności npm.
# Poprawki Alpine i usunięcie npm, którego proces nie używa (ADR-0166).
RUN apk upgrade --no-cache \
 && apk add --no-cache ffmpeg \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*

WORKDIR /app
COPY src/ ./src/
# Nota licencyjna GPLv3 dla ffmpeg (ADR-0069) - wymagana przy publikacji obrazu.
COPY THIRD_PARTY_NOTICES.md ./THIRD_PARTY_NOTICES.md

# Nie root (AGENTS.md § 5: minimalne uprawnienia procesu z sekretami).
USER node

CMD ["node", "src/index.mjs"]
