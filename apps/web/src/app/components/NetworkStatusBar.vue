<script setup lang="ts">
/**
 * Pasek stanu sieci (P-07): pokazuje wyłącznie brak połączenia.
 * Informacja o wieku danych nie jest już wyświetlana jako pasek na każdej stronie.
 */
import { useI18n } from 'vue-i18n'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'

const { t } = useI18n()
const { isOnline } = useNetworkStatus()
</script>

<template>
  <div
    v-if="!isOnline"
    data-testid="network-status-bar"
    role="status"
    aria-live="polite"
    class="q-px-md q-py-xs bg-warning text-black row items-center no-wrap"
    style="min-height: 32px"
  >
    <q-icon name="mdi-cloud-off-outline" class="q-mr-sm" />
    <span data-testid="network-offline-text">{{ t('offline.banner') }}</span>
  </div>
</template>
