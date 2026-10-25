<script setup lang="ts">
/**
 * Informacja o zapisach czekających na wysłanie (P-04, ADR-0005 § 4).
 *
 * Nie blokuje interfejsu. Kolejka jest opróżniana przy zdarzeniu `online`,
 * powrocie do aplikacji i starcie; tutaj pokazujemy stan i pozwalamy
 * ponowić albo odrzucić operację trwale nieudaną.
 */
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { QBtn, QBanner, QIcon } from 'quasar'
import type { QueuedWrite } from '@ordynariat/api-client'
import { writeQueue } from '@/app/queue'

const { t } = useI18n()
const pending = ref(0)
const failed = ref<QueuedWrite[]>([])
let unsubscribe: (() => void) | null = null

const refresh = async (): Promise<void> => {
  try {
    const entries = await writeQueue.list()
    pending.value = entries.length
    failed.value = entries.filter((entry) => entry.state === 'failed')
  } catch {
    // IndexedDB zablokowana (tryb prywatny) - nie pokazujemy fałszywego stanu.
    pending.value = 0
    failed.value = []
  }
}

const flush = (): void => {
  void writeQueue.flush().then(refresh, refresh)
}

const retry = (id: string): void => {
  void writeQueue.retry(id).then(flush, refresh)
}

const discard = (id: string): void => {
  void writeQueue.discard(id).then(refresh, refresh)
}

const onOnline = (): void => flush()
const onVisibility = (): void => {
  if (document.visibilityState === 'visible') flush()
}

onMounted(() => {
  unsubscribe = writeQueue.subscribe((count) => {
    pending.value = count
    void refresh()
  })
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisibility)
  if (navigator.onLine) flush()
})

onUnmounted(() => {
  unsubscribe?.()
  window.removeEventListener('online', onOnline)
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <QBanner
    v-if="pending > 0"
    dense
    class="bg-info text-white"
    role="status"
    aria-live="polite"
    data-testid="offline-queue-banner"
  >
    <template #avatar>
      <QIcon name="mdi-cloud-upload-outline" />
    </template>
    {{ t('pwa.queuePending', { count: pending }) }}
    <template #action>
      <QBtn
        flat
        dense
        no-caps
        :label="t('pwa.queueSendNow')"
        data-testid="offline-queue-send"
        @click="flush"
      />
    </template>
  </QBanner>

  <QBanner
    v-if="failed.length > 0"
    dense
    class="bg-negative text-white"
    role="alert"
    data-testid="offline-queue-failed"
  >
    <template #avatar>
      <QIcon name="mdi-alert-circle-outline" />
    </template>
    <div v-for="entry in failed" :key="entry.id" class="q-py-xs">
      {{ entry.lastError ?? t('pwa.queueFailed') }}
      <QBtn
        flat
        dense
        no-caps
        :label="t('pwa.queueRetry')"
        data-testid="offline-queue-retry"
        @click="retry(entry.id)"
      />
      <QBtn
        flat
        dense
        no-caps
        :label="t('pwa.queueDiscard')"
        data-testid="offline-queue-discard"
        @click="discard(entry.id)"
      />
    </div>
  </QBanner>
</template>
