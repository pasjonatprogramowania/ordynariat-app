<script setup lang="ts">
/** Strefa Ducha - lista modlitw z API wg kategorii. */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { filterPrayers, prayerCategoryList, useLibraryStore } from '@/stores/library'

const { t } = useI18n()
const library = useLibraryStore()
const query = ref('')
const selectedCategories = ref<string[]>([])

const categories = computed(() => prayerCategoryList(library.prayers))
const prayers = computed(() =>
  filterPrayers(
    [...library.prayers].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    query.value,
    selectedCategories.value,
  ),
)

const toggleCategory = (category: string): void => {
  selectedCategories.value = selectedCategories.value.includes(category)
    ? selectedCategories.value.filter((item) => item !== category)
    : [...selectedCategories.value, category]
}
</script>

<template>
  <q-page padding>
    <q-input
      v-model="query"
      name="prayers-search"
      :label="t('prayer.search')"
      outlined
      clearable
      class="q-mb-md"
    >
      <template #prepend><q-icon name="mdi-magnify" /></template>
    </q-input>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <h2 class="text-subtitle1">{{ t('prayer.inspiration') }}</h2>
      <p class="text-body2 text-grey-7 q-mt-xs">{{ t('prayer.inspirationText') }}</p>
    </q-card>

    <h2 class="text-subtitle1 q-mb-sm">{{ t('prayer.categories') }}</h2>
    <div
      v-if="categories.length"
      class="row q-gutter-xs q-mb-sm"
      role="group"
      :aria-label="t('prayer.filterCategories')"
      data-testid="prayer-categories"
    >
      <q-chip
        v-for="category in categories"
        :key="category"
        clickable
        color="primary"
        :outline="!selectedCategories.includes(category)"
        :text-color="selectedCategories.includes(category) ? 'white' : 'primary'"
        :aria-pressed="selectedCategories.includes(category) ? 'true' : 'false'"
        class="utd-filter-chip"
        @click="toggleCategory(category)"
      >
        {{ category }}
      </q-chip>
    </div>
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

<style scoped>
.utd-filter-chip {
  min-height: 44px;
  padding: 0 16px;
  font-size: 14px;
}
</style>
