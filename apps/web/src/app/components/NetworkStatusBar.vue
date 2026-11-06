<script setup lang="ts">
/**
 * Pasek stanu sieci (P-07): brak połączenia albo dane z wygasłego cache.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'

const props = defineProps<{
  lastUpdatedAt?: string | null
  stale?: boolean
}>()

const { t } = useI18n()
const { isOnline } = useNetworkStatus()

const staleOnly = computed(() => props.stale === true && isOnline.value)
</script>

<template>
  <div
    v-if="!isOnline || staleOnly"
    data-testid="network-status-bar"
    role="status"
    aria-live="polite"
    class="q-px-md q-py-xs bg-warning text-black row items-center no-wrap"
    style="min-height: 32px"
  >
    <q-icon :name="staleOnly ? 'mdi-alert-circle-outline' : 'mdi-cloud-off-outline'" class="q-mr-sm" />
    <span v-if="staleOnly" data-testid="network-stale-text">{{ t('offline.stale') }}</span>
    <span v-else data-testid="network-offline-text">{{ t('offline.banner') }}</span>
  </div>
</template>
