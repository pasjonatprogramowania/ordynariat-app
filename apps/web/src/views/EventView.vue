<script setup lang="ts">
/** Szczegóły wydarzenia z planu - dane z API, nawigacja przez OpenStreetMap. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { useLibraryStore } from '@/stores/library'

const { t } = useI18n()
const route = useRoute()
const library = useLibraryStore()

const event = computed(() => library.eventBySlug(String(route.params.slug)))
const time = (value?: string): string =>
  value ? new Date(value).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : ''
const navigationUrl = computed(() =>
  event.value?.lat != null && event.value.lng != null
    ? `https://www.openstreetmap.org/directions?to=${event.value.lat},${event.value.lng}`
    : '',
)
</script>

<template>
  <q-page padding>
    <template v-if="event">
      <q-btn
        flat
        color="primary"
        no-caps
        icon="mdi-arrow-left"
        :label="t('common.back')"
        :to="{ name: 'plan' }"
        class="q-mb-sm"
      />
      <p class="text-body2 text-grey-7">{{ event.placeName }}</p>
      <h1 class="text-h5 q-mb-md">{{ event.title }}</h1>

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
          class="text-body2 text-primary"
          :href="`tel:${event.contactPhone.replace(/\s/g, '')}`"
        >
          {{ event.contactPhone }}
        </a>
      </q-card>

      <q-btn
        v-if="navigationUrl"
        color="primary"
        no-caps
        icon="mdi-navigation"
        :label="t('plan.navigate')"
        :href="navigationUrl"
        target="_blank"
        rel="noopener"
      />
    </template>

    <EmptyState v-else icon="mdi-calendar-remove" :title="t('common.empty')" />
  </q-page>
</template>
