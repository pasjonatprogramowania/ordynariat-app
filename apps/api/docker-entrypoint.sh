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
if [ -n "${PB_ADMIN_EMAIL:-}" ] && [ -n "${PB_ADMIN_PASSWORD:-}" ]; then
    echo "[entrypoint] zakładanie konta superadministratora..."
    "$PB_BIN" superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD"
fi

echo "[entrypoint] stosowanie migracji z ${MIGRATIONS_DIR}..."
"$PB_BIN" migrate up --dir="$DATA_DIR" --migrationsDir="$MIGRATIONS_DIR"

echo "[entrypoint] start API na 0.0.0.0:8090"
exec "$PB_BIN" serve \
    --http=0.0.0.0:8090 \
    --dir="$DATA_DIR" \
    --migrationsDir="$MIGRATIONS_DIR" \
    --hooksDir="$HOOKS_DIR" \
    --encryptionEnv=PB_ENCRYPTION_KEY
