<script setup lang="ts">
/**
 * Kafelek statusu systemu (E3-12) - tytuł, wartość i kolor wg wagi.
 * Kolory wyłącznie z palety Quasara (bez własnego CSS).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StatusSeverity } from '@/utils/status'

const { t } = useI18n()

const props = defineProps<{
  name: string
  title: string
  value: string
  severity: StatusSeverity
  hint?: string
}>()

/** Kolor kafelka: ok = zielony, warning = bursztynowy, error = czerwony. */
const color = computed(() =>
  props.severity === 'ok' ? 'positive' : props.severity === 'warning' ? 'warning' : 'negative',
)

/** Etykieta wagi z istniejących kluczy (`status.ok/warning/error`). */
const severityLabel = computed(() => t(`status.${props.severity}`))
</script>

<template>
  <q-card :data-testid="`admin-status-card-${name}`">
    <q-card-section>
      <div class="row items-center justify-between">
        <div class="text-subtitle2">{{ title }}</div>
        <q-badge :color="color">{{ severityLabel }}</q-badge>
      </div>
      <div class="text-h6 q-mt-sm">{{ value }}</div>
      <div v-if="hint" class="text-caption text-grey-7 q-mt-xs">{{ hint }}</div>
    </q-card-section>
  </q-card>
</template>
