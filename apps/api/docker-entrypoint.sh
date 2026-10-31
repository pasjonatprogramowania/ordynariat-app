#!/bin/sh
# Entrypoint kontenera API (PocketBase 0.40.5).
# Kolejność: konto superadministratora -> migracje -> serve.
set -e

PB_BIN=/pb/pocketbase
DATA_DIR=/pb/pb_data
MIGRATIONS_DIR=/pb/pb_migrations
HOOKS_DIR=/pb/pb_hooks

# Konto superadministratora zakładamy wyłącznie wtedy, gdy podano komplet danych.
# Po pierwszym uruchomieniu usuń PB_ADMIN_EMAIL i PB_ADMIN_PASSWORD ze środowiska.
# Uwaga: `--encryptionEnv` jest flagą globalną i MUSI być podana także przy
# upsert/migrate — bez niej te komendy nie odszyfrują ustawień zapisanych
# przez działające API (błąd "invalid settings db data or missing encryption key").
if [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] zakładanie konta superadministratora..."
    "$PB_BIN" superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD" \
        --dir="$DATA_DIR" --encryptionEnv=PB_ENCRYPTION_KEY
fi

echo "[entrypoint] stosowanie migracji z ${MIGRATIONS_DIR}..."
"$PB_BIN" migrate up --dir="$DATA_DIR" --migrationsDir="$MIGRATIONS_DIR" \
    --encryptionEnv=PB_ENCRYPTION_KEY

echo "[entrypoint] start API na 0.0.0.0:8090"
exec "$PB_BIN" serve \
    --http=0.0.0.0:8090 \
    --dir="$DATA_DIR" \
    --migrationsDir="$MIGRATIONS_DIR" \
    --hooksDir="$HOOKS_DIR" \
    --encryptionEnv=PB_ENCRYPTION_KEY
