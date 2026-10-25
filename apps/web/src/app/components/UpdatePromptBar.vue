<script setup lang="ts">
/**
 * Pasek „Dostępna nowa wersja" (P-05, ADR-0005 § 5).
 *
 * Nie jest modalem: nie blokuje pracy z formularzem. Czytnik ekranu ogłasza
 * zmianę przez `role="status"`, a decyzję podejmuje użytkownik.
 */
import { useI18n } from 'vue-i18n'
import { QBanner, QBtn, QIcon } from 'quasar'

defineProps<{
  /** `needRefresh` z `useUpdatePrompt` i brak aktywnego odroczenia. */
  visible: boolean
}>()

const emit = defineEmits<{
  /** Użytkownik chce przeładować aplikację do nowej wersji. */
  update: []
  /** Użytkownik odkłada aktualizację o 24 h. */
  later: []
}>()

const { t } = useI18n()
</script>

<template>
  <QBanner
    v-if="visible"
    dense
    class="bg-info text-white"
    role="status"
    aria-live="polite"
    data-testid="update-prompt"
  >
    <template #avatar>
      <QIcon name="mdi-update" />
    </template>
    {{ t('pwa.newVersion') }}
    <template #action>
      <QBtn
        flat
        dense
        no-caps
        :label="t('pwa.refresh')"
        data-testid="update-refresh"
        @click="emit('update')"
      />
      <QBtn flat dense no-caps :label="t('pwa.later')" data-testid="update-later" @click="emit('later')" />
    </template>
  </QBanner>
</template>
