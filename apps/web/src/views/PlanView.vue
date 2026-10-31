<script setup lang="ts">
/** Plan pielgrzymki - dni i wydarzenia z API (store `library`). */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import CalendarFeedCard from '@/features/plan/components/CalendarFeedCard.vue'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()

const days = computed(() => [...library.planDays].sort((a, b) => a.dayNumber - b.dayNumber))
const timeOf = (value: string): string =>
  new Date(value).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })

const printPlan = () => window.print()
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-sm" data-testid="plan-title">{{ t('plan.title') }}</h1>
    <p v-if="pilgrimage.active" class="text-body2 text-grey-7 q-mb-md">{{ pilgrimage.active.name }}</p>

    <q-banner v-if="!days.length" dense class="bg-info text-white q-mb-md">
      {{ t('plan.empty') }}
    </q-banner>

    <section v-for="day in days" :key="day.id" class="q-mb-lg">
      <h2 class="text-h6">{{ t('plan.day', { number: day.dayNumber }) }}</h2>
      <p v-if="day.route" class="text-body2 text-grey-7 q-mb-sm">{{ day.route }}</p>
      <q-list bordered separator>
        <q-item
          v-for="event in library.eventsByDay.get(day.id) ?? []"
          :key="event.id"
          clickable
          :to="{ name: 'plan-event', params: { slug: event.slug } }"
        >
          <q-item-section avatar><q-icon name="mdi-map-marker-outline" color="primary" /></q-item-section>
          <q-item-section>
            <q-item-label>{{ timeOf(event.startsAt) }} - {{ event.title }}</q-item-label>
            <q-item-label caption>{{ event.placeName }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <q-icon name="mdi-chevron-right" color="grey-6" aria-hidden="true" />
          </q-item-section>
        </q-item>
      </q-list>
    </section>

    <CalendarFeedCard v-if="pilgrimage.active" :pilgrimage-id="pilgrimage.active.id" />

    <q-btn
      outline
      color="primary"
      no-caps
      icon="mdi-file-pdf-box"
      :label="t('plan.download')"
      @click="printPlan"
    />
  </q-page>
</template>
