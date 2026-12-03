<script setup lang="ts">
/**
 * Podgląd modlitw dla panelu organizatora - lista, a po wybraniu treść w akapitach.
 * Tylko czytanie: bez zapisu, udostępniania i ulubionych.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { QBtn, QCard, QChip, QIcon, QItem, QItemLabel, QItemSection, QList } from 'quasar'
import type { Prayer } from '@ordynariat/shared'
import { splitPrayerSections } from '../../utils/prayerSections.js'
import EmptyState from '../EmptyState.vue'
import ListSkeleton from '../ListSkeleton.vue'

const props = withDefaults(
  defineProps<{
    /** Modlitwy do pokazania. */
    prayers: Prayer[]
    /** Trwa ładowanie - pokaż szkielet zamiast pustego stanu. */
    loading?: boolean
    /** Nagłówek pustego stanu. */
    emptyTitle: string
  }>(),
  { loading: false },
)

const { t } = useI18n()

const selectedPrayer = ref<Prayer | null>(null)

watch(
  () => props.prayers,
  (prayers) => {
    if (selectedPrayer.value && !prayers.some((prayer) => prayer.id === selectedPrayer.value?.id)) {
      selectedPrayer.value = null
    }
  },
)
</script>

<template>
  <template v-if="!selectedPrayer">
    <ListSkeleton v-if="loading && !prayers.length" :rows="5" />
    <EmptyState v-else-if="!prayers.length" icon="mdi-hands-pray" :title="emptyTitle" />
    <QList v-else bordered separator role="none">
      <QItem v-for="prayer in prayers" :key="prayer.id" clickable @click="selectedPrayer = prayer">
        <QItemSection>
          <QItemLabel>{{ prayer.title }}</QItemLabel>
          <QItemLabel v-if="prayer.subtitle" caption>{{ prayer.subtitle }}</QItemLabel>
        </QItemSection>
        <QItemSection side class="row items-center q-gutter-sm">
          <QChip v-if="prayer.category" outline size="sm" :label="prayer.category" />
          <QIcon name="mdi-chevron-right" />
        </QItemSection>
      </QItem>
    </QList>
  </template>

  <div v-else>
    <QBtn
      flat
      no-caps
      icon="mdi-arrow-left"
      :label="t('common.back', 'Wróć')"
      style="min-height: 44px"
      @click="selectedPrayer = null"
    />

    <div v-if="selectedPrayer.category" class="text-caption text-grey-7">
      {{ selectedPrayer.category }}
    </div>
    <h2 class="text-h5 q-mb-md">{{ selectedPrayer.title }}</h2>

    <QCard flat bordered class="q-pa-md">
      <p
        v-for="(section, index) in splitPrayerSections(selectedPrayer.body)"
        :key="index"
        class="prayer-section"
      >
        {{ section }}
      </p>
    </QCard>
  </div>
</template>

<style scoped>
.prayer-section {
  line-height: 1.9;
}
.prayer-section:last-child {
  margin-bottom: 0;
}
</style>
