<script setup lang="ts">
/** Strefa Ducha - lista modlitw z API wg kategorii. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useLibraryStore } from '@/stores/library'

const { t } = useI18n()
const library = useLibraryStore()

const prayers = computed(() => [...library.prayers].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)))
</script>

<template>
  <q-page padding>
    <q-card flat bordered class="q-pa-md q-mb-md">
      <h2 class="text-subtitle1">{{ t('prayer.inspiration') }}</h2>
      <p class="text-body2 text-grey-7 q-mt-xs">{{ t('prayer.inspirationText') }}</p>
    </q-card>

    <h2 class="text-subtitle1 q-mb-sm">{{ t('prayer.categories') }}</h2>
    <ListSkeleton v-if="library.loading && !prayers.length" :rows="4" />
    <EmptyState v-else-if="!prayers.length" :title="t('common.empty')" />
    <q-list v-else bordered separator>
      <q-item
        v-for="prayer in prayers"
        :key="prayer.id"
        clickable
        :to="{ name: 'modlitwa', params: { slug: prayer.slug } }"
      >
        <q-item-section>
          <q-item-label>{{ prayer.title }}</q-item-label>
          <q-item-label caption>{{ prayer.subtitle }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <div class="row items-center q-gutter-xs">
            <q-chip v-if="prayer.category" size="sm" outline>{{ prayer.category }}</q-chip>
            <q-icon name="mdi-chevron-right" />
          </div>
        </q-item-section>
      </q-item>
    </q-list>
  </q-page>
</template>
