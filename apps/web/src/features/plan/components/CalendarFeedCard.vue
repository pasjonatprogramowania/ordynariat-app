<script setup lang="ts">
/**
 * Karta subskrypcji kalendarza (E5, C-01): adres feeda iCal do skopiowania
 * oraz wejścia „Dodaj do kalendarza” (subskrypcja webcal, Google, plik .ics).
 * Adres pobiera tylko po zalogowaniu (endpoint link wymaga auth);
 * adres nie trafia do `localStorage`.
 */
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { notifyLater } from '@/app/notifyLater'
import { useCalendarFeed } from '@/features/plan/composables/useCalendarFeed'
import {
  googleSubscribeUrl,
  isPublicFeedUrl,
  PLAN_ICS_FILENAME,
  webcalUrl,
} from '@/features/plan/utils/calendarSubscription'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ pilgrimageId: string }>()

const { t } = useI18n()
const session = useSessionStore()
const { feedUrl, loading, error, ensureFeedUrl, copyFeedUrl } = useCalendarFeed()

const cordova = isCordovaApp()
/** W Cordowie link musi być osiągalny poza WebView; `localhost` daje martwy klik. */
const feedHref = computed(() => {
  if (!feedUrl.value) return null
  return !cordova || isPublicFeedUrl(feedUrl.value) ? feedUrl.value : null
})
const webcalHref = computed(() => (cordova ? null : webcalUrl(feedUrl.value)))
const googleHref = computed(() => (cordova && !feedHref.value ? null : googleSubscribeUrl(feedUrl.value)))

onMounted(() => {
  if (session.isAuthenticated) void ensureFeedUrl(props.pilgrimageId)
})

const copy = async (): Promise<void> => {
  const result = await copyFeedUrl()
  if (result.ok) {
    notifyLater({ type: 'positive', message: t('calendar.copied') })
  } else {
    notifyLater({ type: 'warning', message: t('calendar.copyFailed') })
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
              <q-item
                v-if="!cordova"
                tag="a"
                class="calendar-link"
                data-testid="calendar-feed-webcal"
                :href="webcalHref ?? undefined"
                :disable="!webcalHref"
                :clickable="Boolean(webcalHref)"
              >
                <q-item-section>
                  <q-item-label>{{ t('calendar.subscribe') }}</q-item-label>
                  <q-item-label caption>{{ t('calendar.subscribeHint') }}</q-item-label>
                </q-item-section>
              </q-item>
              <q-item
                tag="a"
                class="calendar-link"
                data-testid="calendar-feed-google"
                :href="googleHref ?? undefined"
                target="_blank"
                rel="noopener noreferrer"
                :disable="!googleHref"
                :clickable="Boolean(googleHref)"
              >
                <q-item-section>
                  <q-item-label>{{ t('calendar.google') }}</q-item-label>
                </q-item-section>
              </q-item>
              <q-item
                tag="a"
                class="calendar-link"
                data-testid="calendar-feed-download"
                :href="feedHref ?? undefined"
                :download="cordova ? undefined : PLAN_ICS_FILENAME"
                :target="cordova ? '_blank' : undefined"
                :rel="cordova ? 'noopener noreferrer' : undefined"
                :disable="!feedHref"
                :clickable="Boolean(feedHref)"
              >
                <q-item-section>
                  <q-item-label>{{ t('calendar.downloadPlan') }}</q-item-label>
                </q-item-section>
              </q-item>
            </q-list>
            <p
              v-if="cordova"
              data-testid="calendar-cordova-hint"
              class="text-caption text-grey-7 q-ma-sm q-mb-none"
            >
              {{ t('calendar.cordovaHint') }}
            </p>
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

<style scoped>
/*
 * Pozycje menu są linkami (`q-item tag="a"`), ale mają wyglądać jak zwykłe
 * wiersze listy: kolor tekstu z motywu, bez podkreślenia i bez niebieskiego
 * koloru przeglądarki. Cały wiersz jest obszarem dotyku (min. 44 px).
 */
.calendar-link {
  color: inherit;
  text-decoration: none;
  min-height: 44px;
}

.calendar-link:hover .q-item__label,
.calendar-link:focus-visible .q-item__label {
  text-decoration: underline;
}

.calendar-link:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: -2px;
}
</style>
