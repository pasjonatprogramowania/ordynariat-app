<script setup lang="ts">
/** Podgląd planu pielgrzymki w panelu organizatora - tylko odczyt. */
import type { PilgrimageEvent, PlanDay } from '@ordynariat/shared'
import { parseTimestamp } from '@ordynariat/shared'
import { QBtn, QCard, QIcon, QImg, QItem, QItemLabel, QItemSection, QList } from 'quasar'
import { computed, ref } from 'vue'
import EmptyState from '../EmptyState.vue'
import ListSkeleton from '../ListSkeleton.vue'
import { useChatText } from '../chat/useChatText.js'

const props = withDefaults(
  defineProps<{
    days: PlanDay[]
    eventsByDay: Map<string, PilgrimageEvent[]>
    pilgrimageName?: string
    loading?: boolean
    emptyTitle: string
    /** Adres zdjęcia wydarzenia (plik protected: token dostarcza właściciel widoku). */
    eventImageUrl?: (event: PilgrimageEvent) => string
  }>(),
  { pilgrimageName: '', loading: false, eventImageUrl: undefined },
)

const { t } = useChatText()
const selectedEvent = ref<PilgrimageEvent | null>(null)

const sortedDays = computed(() => [...props.days].sort((a, b) => a.dayNumber - b.dayNumber))

const imageOf = (event: PilgrimageEvent): string => props.eventImageUrl?.(event) ?? ''

const timeOf = (value?: string | null): string => {
  const parsed = parseTimestamp(value)
  return parsed
    ? parsed.toLocaleTimeString('pl-PL', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Warsaw',
      })
    : ''
}
</script>

<template>
  <div>
    <template v-if="!selectedEvent">
      <ListSkeleton v-if="loading && !sortedDays.length" :rows="3" />

      <EmptyState v-else-if="!sortedDays.length" icon="mdi-calendar-remove" :title="emptyTitle" />

      <template v-else>
        <p v-if="pilgrimageName" class="text-body2 text-grey-7 q-mb-md">{{ pilgrimageName }}</p>

        <section v-for="day in sortedDays" :key="day.id" class="q-mb-lg">
          <h2 class="text-h6">
            {{ t('plan.day', `Dzień ${day.dayNumber}`, { number: day.dayNumber }) }}
          </h2>
          <p v-if="day.route" class="text-body2 text-grey-7 q-mb-sm">{{ day.route }}</p>
          <QList bordered separator role="none">
            <QItem
              v-for="ev in eventsByDay.get(day.id) ?? []"
              :key="ev.id"
              clickable
              @click="selectedEvent = ev"
            >
              <QItemSection avatar>
                <QImg
                  v-if="imageOf(ev)"
                  :src="imageOf(ev)"
                  :alt="ev.title"
                  width="44px"
                  height="44px"
                  fit="cover"
                  loading="lazy"
                  class="rounded-borders"
                  data-testid="plan-preview-event-image"
                />
                <QIcon v-else name="mdi-map-marker-outline" color="primary" />
              </QItemSection>
              <QItemSection>
                <QItemLabel>{{ timeOf(ev.startsAt) }} - {{ ev.title }}</QItemLabel>
                <QItemLabel caption>{{ ev.placeName }}</QItemLabel>
              </QItemSection>
              <QItemSection side>
                <QIcon name="mdi-chevron-right" color="grey-6" aria-hidden="true" />
              </QItemSection>
            </QItem>
          </QList>
        </section>
      </template>
    </template>

    <template v-else>
      <QBtn
        flat
        color="accent"
        no-caps
        icon="mdi-arrow-left"
        :label="t('common.back', 'Wstecz')"
        class="q-mb-sm"
        style="min-height: 44px"
        data-testid="plan-event-back"
        @click="selectedEvent = null"
      />
      <p v-if="selectedEvent.placeName" class="text-body2 text-grey-7">
        {{ selectedEvent.placeName }}
      </p>
      <h2 class="text-h5 q-mb-md">{{ selectedEvent.title }}</h2>

      <QCard v-if="imageOf(selectedEvent)" flat bordered class="q-mb-md">
        <QImg
          :src="imageOf(selectedEvent)"
          :alt="selectedEvent.title"
          fit="contain"
          height="220px"
          loading="lazy"
          data-testid="plan-preview-event-detail-image"
        />
      </QCard>

      <QCard flat bordered class="q-pa-md q-mb-md">
        <p class="row items-center q-mb-sm">
          <QIcon name="mdi-clock-outline" size="20px" class="q-mr-sm" />
          <strong>{{ t('plan.time', 'Godzina') }}:</strong>&nbsp;{{ timeOf(selectedEvent.startsAt) }}
          <template v-if="selectedEvent.endsAt"> - {{ timeOf(selectedEvent.endsAt) }}</template>
        </p>
        <p class="row items-center">
          <QIcon name="mdi-map-marker-outline" size="20px" class="q-mr-sm" />
          <strong>{{ t('plan.place', 'Miejsce') }}:</strong>&nbsp;{{ selectedEvent.placeName }}
        </p>
        <p v-if="selectedEvent.address" class="text-body2 text-grey-7 q-mt-sm">
          {{ selectedEvent.address }}
        </p>
      </QCard>

      <QCard
        v-if="selectedEvent.description || selectedEvent.tips?.length"
        flat
        bordered
        class="q-pa-md q-mb-md"
      >
        <h2 class="text-subtitle1 q-mb-sm">{{ t('plan.description', 'Opis') }}</h2>
        <p v-if="selectedEvent.description" class="text-body2">{{ selectedEvent.description }}</p>
        <ul v-if="selectedEvent.tips?.length" class="text-body2 q-mt-sm q-pl-md">
          <li v-for="tip in selectedEvent.tips" :key="tip">{{ tip }}</li>
        </ul>
      </QCard>

      <QCard v-if="selectedEvent.contactName" flat bordered class="q-pa-md q-mb-md">
        <h2 class="text-subtitle1 q-mb-sm">{{ t('plan.contact', 'Kontakt') }}</h2>
        <p class="text-body2">
          <strong>{{ selectedEvent.contactName }}</strong>
          <span v-if="selectedEvent.contactRole"> - {{ selectedEvent.contactRole }}</span>
        </p>
        <a
          v-if="selectedEvent.contactPhone"
          class="text-body2 text-accent"
          style="display: inline-flex; align-items: center; min-height: 44px"
          :href="`tel:${selectedEvent.contactPhone.replace(/\s/g, '')}`"
        >
          {{ selectedEvent.contactPhone }}
        </a>
      </QCard>
    </template>
  </div>
</template>
