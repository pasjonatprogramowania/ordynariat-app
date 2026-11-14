<script setup lang="ts">
/** Szczegóły wydarzenia z planu - dane z API, nawigacja przez natywną aplikację map. */
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { parseTimestamp } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { buildNavigationUrl, navigationTarget } from '@/utils/navigation'
import AddToCalendarButton from '@/features/plan/components/AddToCalendarButton.vue'
import { useCalendarFeed } from '@/features/plan/composables/useCalendarFeed'
import { buildGoogleCalendarUrl } from '@/features/plan/utils/googleCalendarLink'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const route = useRoute()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const calendar = useCalendarFeed()

const event = computed(() => library.eventBySlug(String(route.params.slug)))
const time = (value?: string): string => {
  const parsed = parseTimestamp(value)
  return parsed ? parsed.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : ''
}
const navigationUrl = computed(() =>
  event.value?.lat != null && event.value.lng != null
    ? buildNavigationUrl(event.value.lat, event.value.lng, { label: event.value.placeName ?? '' })
    : '',
)
/** Adres Google Calendar (czysty link, bez żądań) i pliku `.ics` wydarzenia. */
const googleUrl = computed(() =>
  event.value ? buildGoogleCalendarUrl(event.value, pilgrimage.active?.name ?? '') : '',
)
const icsUrl = computed(() => (event.value ? calendar.eventIcsUrl(event.value.id) : null))

// Dane pielgrzymki i wydarzeń ładują się asynchronicznie w App.vue - deep link
// do wydarzenia montuje ten widok wcześniej, więc czekamy na oba źródła.
watchEffect(() => {
  const pilgrimageId = pilgrimage.active?.id
  if (event.value && pilgrimageId && session.isAuthenticated) {
    void calendar.ensureFeedUrl(pilgrimageId)
  }
})
</script>

<template>
  <div class="q-layout-padding">
    <template v-if="event">
      <q-btn
        flat
        color="accent"
        no-caps
        icon="mdi-arrow-left"
        :label="t('common.back')"
        :to="{ name: 'plan' }"
        class="q-mb-sm"
      />
      <p class="text-body2 text-grey-7">{{ event.placeName }}</p>
      <h2 class="text-h5 q-mb-md">{{ event.title }}</h2>

      <q-card flat bordered class="q-pa-md q-mb-md">
        <p class="row items-center q-mb-sm">
          <q-icon name="mdi-clock-outline" size="20px" class="q-mr-sm" />
          <strong>{{ t('plan.time') }}:</strong>&nbsp;{{ time(event.startsAt) }}
          <template v-if="event.endsAt"> - {{ time(event.endsAt) }}</template>
        </p>
        <p class="row items-center">
          <q-icon name="mdi-map-marker-outline" size="20px" class="q-mr-sm" />
          <strong>{{ t('plan.place') }}:</strong>&nbsp;{{ event.placeName }}
        </p>
        <p v-if="event.address" class="text-body2 text-grey-7 q-mt-sm">{{ event.address }}</p>
      </q-card>

      <q-card v-if="event.description" flat bordered class="q-pa-md q-mb-md">
        <h2 class="text-subtitle1 q-mb-sm">{{ t('plan.description') }}</h2>
        <p class="text-body2">{{ event.description }}</p>
        <ul v-if="event.tips?.length" class="text-body2 q-mt-sm q-pl-md">
          <li v-for="tip in event.tips" :key="tip">{{ tip }}</li>
        </ul>
      </q-card>

      <q-card v-if="event.contactName" flat bordered class="q-pa-md q-mb-md">
        <h2 class="text-subtitle1 q-mb-sm">{{ t('plan.contact') }}</h2>
        <p class="text-body2">
          <strong>{{ event.contactName }}</strong>
          <span v-if="event.contactRole"> - {{ event.contactRole }}</span>
        </p>
        <a
          v-if="event.contactPhone"
          class="text-body2 text-accent"
          :href="`tel:${event.contactPhone.replace(/\s/g, '')}`"
        >
          {{ event.contactPhone }}
        </a>
      </q-card>

      <div class="row q-gutter-sm">
        <q-btn
          v-if="navigationUrl"
          color="primary"
          no-caps
          icon="mdi-navigation"
          :label="t('plan.navigate')"
          :href="navigationUrl"
          :target="navigationTarget(navigationUrl)"
          rel="noopener"
        />
        <AddToCalendarButton v-if="event" :event="event" :ics-url="icsUrl" :google-url="googleUrl" />
      </div>
    </template>

    <EmptyState v-else icon="mdi-calendar-remove" :title="t('common.empty')" />
  </div>
</template>
