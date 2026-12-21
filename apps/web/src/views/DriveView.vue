<script setup lang="ts">
/**
 * Dysk - linki do zasobów zewnętrznych dla grupy pielgrzyma (ADR-0068).
 * Widoczność wyznacza API (reguły `drive_links`); widok renderuje to, co dostał,
 * i nie otwiera adresów innych niż http(s).
 */
import { motion } from 'motion-v'
import { listItemVariants, listVariants, motionHover, motionPress } from '@ordynariat/ui/motion'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useClipboard } from '@ordynariat/ui'
import { isDriveLinkUrl, type DriveLink } from '@ordynariat/shared'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const { isOnline } = useNetworkStatus()
const { copy } = useClipboard()

const links = ref<DriveLink[]>([])
const loading = ref(false)
const error = ref('')
/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id || pilgrimage.activeId)

/** Defensywnie: adres spoza http(s) nie dostaje przycisku „Otwórz”. */
const openableLinks = computed(() => links.value.filter((item) => isDriveLinkUrl(item.url)))

/** Domena pokazana pod opisem - pomaga rozpoznać, dokąd prowadzi link. */
const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

const fetchLinks = async (): Promise<void> => {
  // Gość widzi bramkę logowania - żadnych żądań do API.
  if (!session.isAuthenticated) return
  const id = pilgrimageId.value
  if (!id) return
  const current = ++requestId
  loading.value = true
  error.value = ''
  links.value = []
  try {
    const repos = await session.loadRepos()
    // `fresh: true` - linki mogą dojść w trakcie pielgrzymki; bez sieci repo zwraca ostatnią wersję.
    // `cacheScope` - cache per użytkownik, bo widoczność zależy od grup (ADR-0068).
    const result = await repos.driveLinks.list(id, {
      fresh: true,
      cacheScope: session.user?.id,
    })
    if (current !== requestId) return
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    links.value = result.data
  } catch {
    // Dynamiczny import repo może odrzucić (np. brak chunku po offline) - pokaż błąd, nie pustkę.
    if (current === requestId) error.value = t('common.error')
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch([pilgrimageId, () => session.isAuthenticated], () => void fetchLinks(), { immediate: true })
</script>

<template>
  <div class="q-layout-padding" :aria-busy="loading">
    <span v-if="loading" class="drive-sr-only" role="status">{{ t('common.loading') }}</span>
    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('driveLinks.loginRequired')"
      :action-label="t('account.loginCta')"
      @action="router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <q-banner v-if="error" class="bg-warning text-white q-mb-md" role="alert" data-testid="drive-error">
        {{ error }}
        <template #action>
          <q-btn flat no-caps :label="t('common.retry')" data-testid="drive-retry" @click="fetchLinks" />
        </template>
      </q-banner>

      <ListSkeleton v-if="loading && !links.length" :rows="3" />

      <div v-else-if="!loading && !openableLinks.length && !error" data-testid="drive-empty">
        <EmptyState icon="mdi-folder-open-outline" :title="t('driveLinks.empty')" />
      </div>

      <motion.ul
        v-else
        class="drive-list"
        data-testid="drive-list"
        :variants="listVariants"
        initial="hidden"
        animate="visible"
      >
        <motion.li
          v-for="item in openableLinks"
          :key="item.id"
          class="drive-card"
          data-testid="drive-card"
          :variants="listItemVariants"
          :while-press="motionPress"
          :while-hover="motionHover"
        >
          <div>
            <div class="text-subtitle1 text-weight-bold">{{ item.description }}</div>
            <div class="text-caption text-grey-7">{{ hostOf(item.url) }}</div>
          </div>
          <div class="row q-gutter-sm">
            <q-btn
              color="primary"
              unelevated
              no-caps
              icon="mdi-open-in-new"
              class="drive-action"
              :label="t('driveLinks.open')"
              :aria-label="`${t('driveLinks.open')}: ${item.description}`"
              :href="item.url"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="drive-open"
            />
            <q-btn
              outline
              color="primary"
              no-caps
              icon="mdi-content-copy"
              class="drive-action"
              :label="t('driveLinks.copy')"
              :aria-label="`${t('driveLinks.copy')}: ${item.description}`"
              data-testid="drive-copy"
              @click="copy(item.url, { successMessage: t('driveLinks.copied') })"
            />
          </div>
          <p v-if="!isOnline" class="text-caption text-grey-7" data-testid="drive-offline-hint">
            {{ t('driveLinks.offlineHint') }}
          </p>
        </motion.li>
      </motion.ul>
    </template>
  </div>
</template>

<style scoped>
.drive-list {
  list-style: none;
  margin: 0 auto;
  padding: 0;
  display: grid;
  gap: 12px;
  max-width: 820px;
}
.drive-card {
  display: grid;
  gap: 12px;
  padding: 16px;
  background: var(--q-surface);
  border: 1px solid var(--q-border);
  border-radius: 16px;
}
.drive-action {
  min-height: 44px;
}
.drive-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
