<script setup lang="ts">
/**
 * Przycisk „Dodaj do kalendarza" w widoku wydarzenia (E5, C-02).
 * Dostaje gotowe adresy w propsach — nie zna repozytoriów ani store'ów
 * i nie wykonuje żadnych żądań sieciowych w renderze ani w `onMounted`.
 */
import { computed } from 'vue'
import type { PilgrimageEvent } from '@ordynariat/shared'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { useI18n } from 'vue-i18n'
import { isPublicFeedUrl } from '@/features/plan/utils/calendarSubscription'

const props = defineProps<{ event: PilgrimageEvent; icsUrl: string | null; googleUrl: string }>()

const { t } = useI18n()
const cordova = isCordovaApp()
/** W Cordowie `.ics` otwiera systemowa przeglądarka; `localhost` nie ma sensu. */
const icsHref = computed(() =>
  props.icsUrl && (!cordova || isPublicFeedUrl(props.icsUrl)) ? props.icsUrl : null,
)
</script>

<template>
  <q-btn
    color="primary"
    no-caps
    icon="mdi-calendar-month"
    :label="t('calendar.addToCalendar')"
    data-testid="event-add-calendar"
  >
    <q-menu>
      <q-list style="min-width: 260px">
        <q-item :disable="!icsHref" :clickable="Boolean(icsHref)">
          <q-item-section>
            <a
              data-testid="event-add-calendar-ics"
              :href="icsHref ?? undefined"
              :download="cordova || !icsHref ? undefined : ''"
              :target="cordova ? '_blank' : undefined"
              :rel="cordova ? 'noopener noreferrer' : undefined"
              :aria-disabled="!icsHref"
            >
              {{ t('calendar.downloadIcs') }}
            </a>
            <span v-if="!icsHref" class="text-caption text-grey-7">
              {{ cordova ? t('calendar.feedUnavailableInApp') : t('calendar.feedUnavailable') }}
            </span>
          </q-item-section>
        </q-item>
        <q-item clickable>
          <q-item-section>
            <a
              data-testid="event-add-calendar-google"
              :href="googleUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ t('calendar.google') }}
            </a>
            <p data-testid="calendar-google-notice" class="text-caption text-grey-7 q-mt-xs q-mb-none">
              {{ t('calendar.googleNotice') }}
            </p>
          </q-item-section>
        </q-item>
      </q-list>
      <p
        v-if="!event.endsAt"
        data-testid="calendar-assumed-duration"
        class="text-caption text-grey-7 q-ma-sm"
      >
        {{ t('calendar.assumedDuration') }}
      </p>
    </q-menu>
  </q-btn>
</template>
