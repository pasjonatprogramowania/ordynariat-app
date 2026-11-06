# Obraz usługi wysyłki push (ADR-0012 pkt 10). Tylko runtime — zero kodu klienta.
# Base przypięty digestem (S-08/PR-13); aktualizacja = świadoma zmiana tego pliku.
FROM node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src/ ./src/

# Nie root (AGENTS.md § 5: minimalne uprawnienia procesu z sekretami).
USER node

CMD ["node", "src/index.mjs"]
