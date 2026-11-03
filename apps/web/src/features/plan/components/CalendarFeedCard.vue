<script setup lang="ts">
/**
 * Karta subskrypcji kalendarza (E5, C-01): adres feeda iCal do skopiowania
 * oraz wejścia „Dodaj do kalendarza” (subskrypcja webcal, Google, plik .ics).
 * Adres pobiera tylko po zalogowaniu (endpoint link wymaga auth);
 * adres nie trafia do `localStorage`.
 */
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { useCalendarFeed } from '@/features/plan/composables/useCalendarFeed'
import { googleSubscribeUrl, PLAN_ICS_FILENAME, webcalUrl } from '@/features/plan/utils/calendarSubscription'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ pilgrimageId: string }>()

const { t } = useI18n()
const session = useSessionStore()
const { feedUrl, loading, error, ensureFeedUrl, copyFeedUrl } = useCalendarFeed()

const webcalHref = computed(() => webcalUrl(feedUrl.value))
const googleHref = computed(() => googleSubscribeUrl(feedUrl.value))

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

      <div class="row items-center q-gutter-sm q-mb-sm">
        <q-btn
          color="primary"
          no-caps
          icon="mdi-calendar-plus"
          :label="t('calendar.addToCalendar')"
          :disable="!feedUrl"
          class="q-btn--action"
          data-testid="calendar-feed-add"
        >
          <q-menu>
            <q-list style="min-width: 280px">
              <q-item :disable="!webcalHref" :clickable="Boolean(webcalHref)">
                <q-item-section>
                  <a
                    data-testid="calendar-feed-webcal"
                    :href="webcalHref ?? undefined"
                    :aria-disabled="!webcalHref"
                  >
                    {{ t('calendar.subscribe') }}
                  </a>
                  <span class="text-caption text-grey-7">{{ t('calendar.subscribeHint') }}</span>
                </q-item-section>
              </q-item>
              <q-item :disable="!googleHref" :clickable="Boolean(googleHref)">
                <q-item-section>
                  <a
                    data-testid="calendar-feed-google"
                    :href="googleHref ?? undefined"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {{ t('calendar.google') }}
                  </a>
                </q-item-section>
              </q-item>
              <q-item :disable="!feedUrl" :clickable="Boolean(feedUrl)">
                <q-item-section>
                  <a
                    data-testid="calendar-feed-download"
                    :href="feedUrl ?? undefined"
                    :download="PLAN_ICS_FILENAME"
                    :aria-disabled="!feedUrl"
                  >
                    {{ t('calendar.downloadPlan') }}
                  </a>
                </q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>

        <q-btn
          outline
          color="primary"
          no-caps
          icon="mdi-content-copy"
          :label="t('calendar.copyLink')"
          :loading="loading"
          :disable="!feedUrl"
          class="q-btn--action"
          data-testid="calendar-feed-copy"
          @click="copy"
        />
      </div>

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
