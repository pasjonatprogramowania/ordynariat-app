<script setup lang="ts">
/**
 * Przycisk „Dodaj do kalendarza" w widoku wydarzenia (E5, C-02).
 * Dostaje gotowe adresy w propsach — nie zna repozytoriów ani store'ów
 * i nie wykonuje żadnych żądań sieciowych w renderze ani w `onMounted`.
 */
import type { PilgrimageEvent } from '@ordynariat/shared'
import { useI18n } from 'vue-i18n'

defineProps<{ event: PilgrimageEvent; icsUrl: string | null; googleUrl: string }>()

const { t } = useI18n()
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
        <q-item :disable="!icsUrl" :clickable="Boolean(icsUrl)">
          <q-item-section>
            <a
              data-testid="event-add-calendar-ics"
              :href="icsUrl ?? undefined"
              :download="icsUrl ? '' : undefined"
              :aria-disabled="!icsUrl"
            >
              {{ t('calendar.downloadIcs') }}
            </a>
            <span v-if="!icsUrl" class="text-caption text-grey-7">
              {{ t('calendar.feedUnavailable') }}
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
