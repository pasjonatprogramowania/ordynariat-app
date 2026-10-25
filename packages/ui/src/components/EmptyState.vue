<script setup lang="ts">
/**
 * Komunikat o braku danych - zamiast pustego ekranu.
 * Styl wyłącznie z Quasara - zero własnych reguł CSS.
 */
import { QAvatar, QBtn, QCard, QIcon } from 'quasar'

defineProps<{
  /** Nazwa ikony, np. `mdi-music-off`. */
  icon?: string
  /** Nagłówek komunikatu. */
  title: string
  /** Dodatkowy opis - jedno, dwa zdania. */
  description?: string
  /** Etykieta domyślnego przycisku akcji (slot ma pierwszeństwo). */
  actionLabel?: string
}>()

const emit = defineEmits<{
  /** Kliknięto domyślny przycisk akcji. */
  action: []
}>()
</script>

<template>
  <QCard flat bordered class="q-pa-lg text-center">
    <QAvatar v-if="icon" size="64px" color="primary" text-color="white" class="q-mb-md">
      <QIcon :name="icon" size="36px" />
    </QAvatar>

    <div class="text-h6">{{ title }}</div>
    <div v-if="description" class="text-body2 q-mt-sm">{{ description }}</div>

    <div class="q-mt-md">
      <slot>
        <QBtn v-if="actionLabel" color="primary" no-caps :label="actionLabel" @click="emit('action')" />
      </slot>
    </div>
  </QCard>
</template>
