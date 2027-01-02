# Obraz usługi wysyłki push (ADR-0012 pkt 10). Tylko runtime — zero kodu klienta.
# Base przypięty digestem (S-08/PR-13); aktualizacja = świadoma zmiana tego pliku.
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400

# Poprawki Alpine nowsze niż przypięty obraz bazowy (ADR-0166).
RUN apk upgrade --no-cache

# Kontekst budowania: katalog główny repo. Zależności z głównego package-lock.json, bo tylko
# jego aktualizuje Dependabot (#787); --ignore-scripts pomija haczyki repo (husky).
# Po instalacji npm znika z obrazu, bo proces uruchamia tylko node (ADR-0166).
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/push-worker/package.json apps/push-worker/
RUN npm ci --omit=dev --workspace @ordynariat/push-worker --ignore-scripts && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
WORKDIR /app/apps/push-worker
COPY apps/push-worker/src/ ./src/

# Nie root (AGENTS.md § 5: minimalne uprawnienia procesu z sekretami).
USER node

CMD ["node", "src/index.mjs"]
