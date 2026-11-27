<script setup lang="ts">
/**
 * Karta mobilna wiersza QTable (tryb `grid`).
 * Treść przez slot domyślny (pary label-wartość, badge), akcje przez slot
 * `actions` renderowane pod treścią. Desktopu nie dotyczy - QTable używa
 * tej karty tylko gdy `:grid="$q.screen.lt.md"`.
 */
defineProps<{
  /** Nagłówek karty - nazwa rekordu. */
  title: string
  /** Zachowany `data-testid` wiersza z trybu tabeli. */
  testid?: string
}>()
</script>

<template>
  <div class="q-pa-xs col-xs-12 col-sm-6 col-md-4">
    <q-card flat bordered class="rtc-card" :data-testid="testid">
      <q-card-section class="rtc-head">
        <slot name="select" />
        <div class="rtc-title">{{ title }}</div>
        <slot name="badge" />
      </q-card-section>
      <q-separator />
      <q-card-section class="rtc-fields">
        <slot />
      </q-card-section>
      <template v-if="$slots.actions">
        <q-separator />
        <q-card-actions class="rtc-actions">
          <slot name="actions" />
        </q-card-actions>
      </template>
    </q-card>
  </div>
</template>

<style>
.rtc-card {
  width: 100%;
  overflow-wrap: anywhere;
}

.rtc-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rtc-title {
  font-size: 1rem;
  font-weight: 600;
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.rtc-fields {
  padding-top: 8px;
  padding-bottom: 8px;
}

.rtc-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
  font-size: 0.9375rem;
}

.rtc-label {
  color: var(--q-secondary, #666);
  flex-shrink: 0;
}

.rtc-value {
  text-align: right;
  min-width: 0;
  overflow-wrap: anywhere;
}

.rtc-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rtc-actions .q-btn {
  min-width: 44px;
  min-height: 44px;
}
</style>
