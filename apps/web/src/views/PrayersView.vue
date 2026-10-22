<script setup lang="ts">
/** Strefa Ducha - lista modlitw z API wg kategorii. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { useLibraryStore } from '@/stores/library'

const { t } = useI18n()
const library = useLibraryStore()

const prayers = computed(() => [...library.prayers].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)))
</script>

<template>
  <q-page padding>
    <p class="text-body2 text-grey-7">{{ t('prayer.title') }}</p>
    <h1 class="text-h5 q-mb-md">{{ t('prayer.title') }}</h1>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <h2 class="text-subtitle1">{{ t('prayer.inspiration') }}</h2>
      <p class="text-body2 text-grey-7 q-mt-xs">{{ t('prayer.inspirationText') }}</p>
    </q-card>

    <h2 class="text-subtitle1 q-mb-sm">{{ t('prayer.categories') }}</h2>
    <EmptyState v-if="!prayers.length" :title="t('common.empty')" />
    <q-list v-else bordered>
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
            <q-chip size="sm" outline>{{ prayer.category }}</q-chip>
            <q-icon name="mdi-chevron-right" />
          </div>
        </q-item-section>
      </q-item>
    </q-list>
  </q-page>
</template>
