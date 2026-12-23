<script setup lang="ts">
/**
 * Informacja o zapisach czekających na wysłanie (P-04, ADR-0005 § 4, A-04).
 *
 * Nie blokuje interfejsu. Kolejka jest opróżniana przez `appData` (online,
 * resume, start); tutaj pokazujemy stan, pozwalamy ponowić/odrzucić wpis
 * trwale nieudany i odróżniamy „0 oczekujących" od niedostępnego magazynu.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { QBtn, QBanner, QIcon } from 'quasar'
import { isCacheStorageFailed, type QueuedWrite } from '@ordynariat/api-client'
import { useSessionStore } from '@/stores/session'
import { useGroupFeaturesStore } from '@/stores/groupFeatures'
import { isSessionReady, writeQueue } from '@/app/queue'
import { isOwnWrite } from '@/app/queueOwner'
import { subscribeNetworkStatus } from '@/app/networkEvents'
import { isChatOffText } from '@/utils/chatAvailability'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const groupFeatures = useGroupFeaturesStore()
const chatDisabled = computed(() => groupFeatures.disabled.includes('chat'))
const chatDisabledNotice = ref(false)
const entries = ref<QueuedWrite[]>([])
const pending = ref(0)
const failed = ref<QueuedWrite[]>([])
const storageKind = ref(writeQueue.storageKind())
const cacheFailed = ref(isCacheStorageFailed())
const authenticated = computed(() => session.isAuthenticated)
const canFlushAsGuest = computed(
  () => entries.value.length > 0 && entries.value.every((entry) => isOwnWrite(entry, null)),
)
const canSend = computed(() => authenticated.value || canFlushAsGuest.value)
const storageWarning = computed(() => storageKind.value === 'memory' || cacheFailed.value)
let unsubscribe: (() => void) | null = null
let unsubscribeNetwork: (() => void) | null = null
let discardingChat = false

/**
 * ADR-0117: usuwamy tylko wpisy, które serwer naprawdę odrzucił z powodu
 * wyłączonego czatu. Niewysłane wpisy (inna pielgrzymka, inna grupa, stara
 * zapisana flaga) zostają w kolejce i czekają normalnie.
 */
const isChatRefused = (entry: QueuedWrite): boolean =>
  entry.kind.startsWith('chat.') && entry.state === 'failed' && isChatOffText(entry.lastError)

const isOwn = (entry: QueuedWrite): boolean => isOwnWrite(entry, session.userId)

/** #768: zalogowany widzi tylko swoje wpisy; gość widzi liczbę wszystkich, bo któreś konto musi się zalogować. */
const visible = (list: QueuedWrite[]): QueuedWrite[] => (authenticated.value ? list.filter(isOwn) : list)

const refresh = async (): Promise<void> => {
  try {
    let list = visible(await writeQueue.list())
    const refused = list.filter((entry) => isOwn(entry) && isChatRefused(entry))
    if (refused.length > 0 && !discardingChat) {
      discardingChat = true
      try {
        for (const entry of refused) await writeQueue.discard(entry.id)
      } finally {
        discardingChat = false
      }
      // Jeden spokojny komunikat zamiast czerwonego alertu wysyłki.
      chatDisabledNotice.value = true
      list = visible(await writeQueue.list())
    }
    entries.value = list
    pending.value = list.length
    failed.value = list.filter((entry) => isOwn(entry) && entry.state === 'failed')
  } catch {
    // Magazyn niedostępny - baner magazynu mówi o tym wprost, nie pokazujemy „0”.
    entries.value = []
    pending.value = 0
    failed.value = []
  }
  // Po `list()` wiadomo już, czy IndexedDB faktycznie się otworzyła.
  storageKind.value = writeQueue.storageKind()
  cacheFailed.value = isCacheStorageFailed()
}

// #768: po zmianie konta baner od razu pokazuje wpisy nowej osoby, a nie poprzedniej.
watch(
  () => session.userId,
  () => {
    chatDisabledNotice.value = false
    void refresh()
  },
)

// Ponowne włączenie czatu czyści spokojny komunikat.
watch(chatDisabled, (off) => {
  if (!off) chatDisabledNotice.value = false
})

const flush = (): void => {
  if (!isSessionReady() || !canSend.value) return
  // Ręczne „Wyślij teraz" ma pominąć backoff - użytkownik właśnie wrócił do sieci.
  void writeQueue
    .resetBackoff()
    // Bez właściciela: także zapis na pielgrzymkę sprzed logowania. Cudze wpisy zatrzymuje
    // `sendQueuedWrite`, a drugi przebieg skasowałby automatyczne ponowienie po błędzie sieci.
    .then(() => writeQueue.flush())
    .then(refresh, refresh)
}

const retry = (id: string): void => {
  void writeQueue.retry(id).then(flush, refresh)
}

const discard = (id: string): void => {
  void writeQueue.discard(id).then(refresh, refresh)
}

const goToLogin = (): void => {
  void router.push({ name: 'logowanie' })
}

onMounted(() => {
  unsubscribe = writeQueue.subscribe(() => void refresh())
  unsubscribeNetwork = subscribeNetworkStatus((status) => {
    if (status === 'online') flush()
  })
  void refresh()
})

onUnmounted(() => {
  unsubscribe?.()
  unsubscribeNetwork?.()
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
    {{ canSend ? t('pwa.queuePending', { count: pending }) : t('pwa.queueNeedsLogin', { count: pending }) }}
    <template #action>
      <QBtn
        v-if="canSend"
        flat
        no-caps
        :label="t('pwa.queueSendNow')"
        data-testid="offline-queue-send"
        @click="flush"
      />
      <QBtn
        v-else
        flat
        no-caps
        :label="t('pwa.queueLogin')"
        data-testid="offline-queue-login"
        @click="goToLogin"
      />
    </template>
  </QBanner>

  <QBanner
    v-if="chatDisabledNotice"
    dense
    class="bg-info text-white"
    role="status"
    aria-live="polite"
    data-testid="offline-queue-chat-disabled"
  >
    <template #avatar>
      <QIcon name="mdi-message-off-outline" />
    </template>
    {{ t('pwa.queueChatDisabled') }}
  </QBanner>

  <QBanner
    v-if="storageWarning"
    dense
    class="bg-warning text-black"
    role="status"
    data-testid="offline-queue-storage"
  >
    <template #avatar>
      <QIcon name="mdi-alert-circle-outline" />
    </template>
    {{ t('pwa.queueStorageUnavailable') }}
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
        no-caps
        :label="t('pwa.queueRetry')"
        data-testid="offline-queue-retry"
        @click="retry(entry.id)"
      />
      <QBtn
        flat
        no-caps
        :label="t('pwa.queueDiscard')"
        data-testid="offline-queue-discard"
        @click="discard(entry.id)"
      />
    </div>
  </QBanner>
</template>
