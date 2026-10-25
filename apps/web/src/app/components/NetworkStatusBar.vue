<script setup lang="ts">
/**
 * Pasek stanu sieci (P-07): brak połączenia + wiek danych z cache.
 *
 * Renderowany w `AppShell` raz dla wszystkich widoków. Nie używa dialogów
 * ani `window.alert` - informacja jest nienachalna i nie blokuje pracy.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatStaleness } from '@/shared/staleness'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'

const props = defineProps<{ lastUpdatedAt?: string | null }>()

const { t, locale } = useI18n()
const { isOnline } = useNetworkStatus()
const now = ref(new Date())
let timer: number | undefined

const ageMs = computed(() =>
  props.lastUpdatedAt ? now.value.getTime() - new Date(props.lastUpdatedAt).getTime() : 0,
)
const staleText = computed(() =>
  props.lastUpdatedAt && ageMs.value >= 15 * 60_000
    ? formatStaleness(props.lastUpdatedAt, now.value, locale.value)
    : '',
)

onMounted(() => {
  timer = window.setInterval(() => (now.value = new Date()), 60_000)
})
onUnmounted(() => {
  if (timer !== undefined) window.clearInterval(timer)
})
</script>

<template>
  <div
    v-if="!isOnline || staleText"
    data-testid="network-status-bar"
    role="status"
    aria-live="polite"
    class="q-px-md q-py-xs bg-warning text-black row items-center no-wrap"
    style="min-height: 32px"
  >
    <q-icon v-if="!isOnline" name="mdi-cloud-off-outline" class="q-mr-sm" />
    <span v-if="!isOnline" data-testid="network-offline-text">{{ t('offline.banner') }}</span>
    <span v-if="staleText" data-testid="network-stale-text" class="q-ml-sm">{{ staleText }}</span>
  </div>
</template>
