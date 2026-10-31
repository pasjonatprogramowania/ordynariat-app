<script setup lang="ts">
/**
 * Karta subskrypcji kalendarza (E5, C-01): adres feeda iCal do skopiowania.
 * Adres pobiera tylko po zalogowaniu (endpoint link wymaga auth);
 * adres nie trafia do `localStorage`.
 */
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { useCalendarFeed } from '@/features/plan/composables/useCalendarFeed'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ pilgrimageId: string }>()

const { t } = useI18n()
const session = useSessionStore()
const { feedUrl, loading, error, ensureFeedUrl, copyFeedUrl } = useCalendarFeed()

onMounted(() => {
  if (session.isAuthenticated) void ensureFeedUrl(props.pilgrimageId)
})

const copy = async (): Promise<void> => {
  const result = await copyFeedUrl()
  if (result.ok) {
    Notify.create({ type: 'positive', message: t('calendar.copied') })
  } else {
    Notify.create({ type: 'warning', message: t('calendar.copyFailed') })
  }
}
</script>

<template>
  <q-card flat bordered class="q-pa-md q-mb-md">
    <h2 class="text-subtitle1 q-mb-xs">{{ t('calendar.title') }}</h2>
    <p class="text-body2 text-grey-7 q-mb-sm">{{ t('calendar.subscriptionHint') }}</p>

    <template v-if="session.isAuthenticated">
      <q-input
        :model-value="feedUrl ?? ''"
        name="calendar-feed-url"
        readonly
        outlined
        dense
        data-testid="calendar-feed-url"
        class="q-mb-sm"
      />
      <q-btn
        color="primary"
        no-caps
        icon="mdi-content-copy"
        :label="t('calendar.copyLink')"
        :loading="loading"
        :disable="!feedUrl"
        data-testid="calendar-feed-copy"
        @click="copy"
      />
      <p v-if="error" data-testid="calendar-feed-error" class="text-negative q-mt-sm q-mb-none">
        {{ error.message }}
      </p>
    </template>
    <p v-else class="text-body2 text-grey-7 q-mb-none">{{ t('calendar.feedUnavailable') }}</p>

    <p data-testid="calendar-refresh-hint" class="text-caption text-grey-7 q-mt-sm q-mb-none">
      {{ t('calendar.refreshHint') }}
    </p>
  </q-card>
</template>
