# Obraz usługi wysyłki push (ADR-0012 pkt 10). Tylko runtime — zero kodu klienta.
FROM node:22-alpine

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY src/ ./src/

# Nie root (AGENTS.md § 5: minimalne uprawnienia procesu z sekretami).
USER node

CMD ["node", "src/index.mjs"]
