# Obraz usługi wysyłki push (ADR-0012 pkt 10). Tylko runtime — zero kodu klienta.
# Base przypięty digestem (S-08/PR-13); aktualizacja = świadoma zmiana tego pliku.
FROM node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202

# Kontekst budowania: katalog główny repo. Zależności z głównego package-lock.json, bo tylko
# jego aktualizuje Dependabot (#787); --ignore-scripts pomija haczyki repo (husky).
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/push-worker/package.json apps/push-worker/
RUN npm ci --omit=dev --workspace @ordynariat/push-worker --ignore-scripts && npm cache clean --force
WORKDIR /app/apps/push-worker
COPY apps/push-worker/src/ ./src/

# Nie root (AGENTS.md § 5: minimalne uprawnienia procesu z sekretami).
USER node

CMD ["node", "src/index.mjs"]
