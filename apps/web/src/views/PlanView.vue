<script setup lang="ts">
/** Plan pielgrzymki - dni i wydarzenia z API (store `library`). */
import { motion } from 'motion-v'
import { listItemVariants, listVariants } from '@ordynariat/ui/motion'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { parseTimestamp } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import CalendarFeedCard from '@/features/plan/components/CalendarFeedCard.vue'
import { useEventImage } from '@/features/plan/composables/useEventImage'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const days = computed(() => [...library.planDays].sort((a, b) => a.dayNumber - b.dayNumber))
const { imageUrl, refreshToken } = useEventImage()
void refreshToken()
const timeOf = (value: string): string => {
  const parsed = parseTimestamp(value)
  return parsed
    ? parsed.toLocaleTimeString('pl-PL', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Warsaw',
      })
    : ''
}

/** Ponawia to, co zawiodło: listę pielgrzymek i/lub treści aktywnej pielgrzymki. */
const retry = async (): Promise<void> => {
  if (!pilgrimage.active) await pilgrimage.load()
  const id = pilgrimage.active?.id || pilgrimage.activeId
  if (id) await library.load(id)
}
</script>

<template>
  <div class="q-layout-padding">
    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('plan.loginRequired')"
      :action-label="t('account.loginCta')"
      data-testid="plan-title"
      @action="$router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <p v-if="pilgrimage.active" class="text-body2 text-grey-7 q-mb-md">{{ pilgrimage.active.name }}</p>

      <q-banner
        v-if="pilgrimage.error"
        dense
        class="bg-negative text-white q-mb-md"
        data-testid="plan-pilgrimage-error"
      >
        {{ t('common.error') }}
        <template #action>
          <q-btn flat no-caps :label="t('common.retry')" @click="retry" />
        </template>
      </q-banner>
      <q-banner
        v-else-if="!pilgrimage.loading && !pilgrimage.active && !pilgrimage.activeId && !days.length"
        dense
        class="bg-warning text-white q-mb-md"
        data-testid="plan-awaiting-assignment"
      >
        {{ t('plan.awaitingAssignment') }}
      </q-banner>

      <template v-if="pilgrimage.loading || (library.loading && !days.length)">
        <div class="text-body2 q-mb-md" role="status">{{ t('common.loading') }}</div>
        <ListSkeleton :rows="3" />
      </template>

      <template v-else>
        <q-banner
          v-if="library.error && (pilgrimage.active || pilgrimage.activeId) && !days.length"
          dense
          class="bg-negative text-white q-mb-md"
          data-testid="plan-error"
        >
          {{ t('plan.loadError') }}
          <template #action>
            <q-btn flat no-caps :label="t('common.retry')" @click="retry" />
          </template>
        </q-banner>
        <q-banner
          v-else-if="!pilgrimage.error && pilgrimage.active && !days.length"
          dense
          class="bg-info text-white q-mb-md"
          data-testid="plan-empty"
        >
          {{ t('plan.empty') }}
        </q-banner>
      </template>

      <motion.div :variants="listVariants" initial="hidden" animate="visible">
        <motion.section v-for="day in days" :key="day.id" class="q-mb-lg" :variants="listItemVariants">
          <h2 class="text-h6">{{ t('plan.day', { number: day.dayNumber }) }}</h2>
          <p v-if="day.route" class="text-body2 text-grey-7 q-mb-sm">{{ day.route }}</p>
          <q-list bordered separator role="none">
            <q-item
              v-for="event in library.eventsByDay.get(day.id) ?? []"
              :key="event.id"
              clickable
              :to="{ name: 'plan-event', params: { slug: event.slug } }"
            >
              <q-item-section avatar>
                <q-img
                  v-if="imageUrl(event)"
                  :src="imageUrl(event)"
                  :alt="event.title"
                  width="44px"
                  height="44px"
                  fit="cover"
                  class="rounded-borders"
                  loading="lazy"
                  data-testid="plan-event-image"
                />
                <q-icon v-else name="mdi-map-marker-outline" color="primary" />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ timeOf(event.startsAt) }} - {{ event.title }}</q-item-label>
                <q-item-label caption>{{ event.placeName }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <q-icon name="mdi-chevron-right" color="grey-6" aria-hidden="true" />
              </q-item-section>
            </q-item>
          </q-list>
        </motion.section>
      </motion.div>

      <CalendarFeedCard v-if="pilgrimage.active" :pilgrimage-id="pilgrimage.active.id" />
    </template>
  </div>
</template>
