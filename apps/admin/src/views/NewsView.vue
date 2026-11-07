<script setup lang="ts">
/**
 * Lista ogłoszeń aktywnej pielgrzymki.
 *
 * Panel nie korzysta z cache treści - po zapisie lista musi być świeża,
 * dlatego `listPage` (bez cache) zamiast publicznego `list`.
 * Tworzenie i edycja w `NewsFormDialog`.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { NewsItem } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import NewsFormDialog from '@/components/content/NewsFormDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({ page: 1, rowsPerPage: rowsPerPage.value, sortBy: 'publishedAt', descending: true })

const items = ref<NewsItem[]>([])
const loading = ref(false)
const error = ref('')
const formOpen = ref(false)
const editTarget = ref<NewsItem | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<NewsItem | null>(null)
const busy = ref(false)

const columns = computed(() => [
  { name: 'title', label: t('news.titleField'), field: 'title', align: 'left' as const },
  { name: 'publishedAt', label: t('news.publishedAt'), field: 'publishedAt', align: 'left' as const },
  { name: 'status', label: t('news.status'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('news.actions'), field: 'id', align: 'right' as const },
])

const formatDate = (value?: string): string => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pl-PL')
}

const fetchList = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const result = await session.repos.news.listPage(pilgrimageId.value, { sort: '-published_at' })
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    items.value = result.data.items
  } finally {
    loading.value = false
  }
}

const openCreate = (): void => {
  editTarget.value = null
  formOpen.value = true
}

const openEdit = (row: NewsItem): void => {
  editTarget.value = row
  formOpen.value = true
}

const askDelete = (row: NewsItem): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  busy.value = true
  try {
    const result = await session.repos.news.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    items.value = items.value.filter((item) => item.id !== target.id)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('news.removed') })
  } finally {
    busy.value = false
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await fetchList()
})

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchList()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-caption text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchList" />
      </template>
    </q-banner>

    <q-table
      v-model:pagination="pagination"
      separator="horizontal"
      :rows="items"
      :columns="columns"
      row-key="id"
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      data-testid="admin-news-list"
      :no-data-label="t('news.empty')"
    >
      <template #body-cell-publishedAt="props">
        <q-td :props="props">{{ formatDate(props.row.publishedAt) }}</q-td>
      </template>
      <template #body-cell-status="props">
        <q-td :props="props">
          <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
            {{ props.row.isPublished ? t('news.published') : t('news.draft') }}
          </q-badge>
        </q-td>
      </template>
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right">
          <q-btn
            flat
            dense
            round
            icon="mdi-pencil"
            :aria-label="t('common.edit')"
            @click="openEdit(props.row)"
          />
          <q-btn
            flat
            dense
            round
            icon="mdi-delete"
            color="negative"
            :aria-label="t('common.delete')"
            @click="askDelete(props.row)"
          />
        </q-td>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.title">
          <div class="rtc-field">
            <span class="rtc-label">{{ t('news.publishedAt') }}</span>
            <span class="rtc-value">{{ formatDate(props.row.publishedAt) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('news.status') }}</span>
            <span class="rtc-value">
              <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
                {{ props.row.isPublished ? t('news.published') : t('news.draft') }}
              </q-badge>
            </span>
          </div>
          <template #actions>
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-pencil"
              :label="t('common.edit')"
              @click="openEdit(props.row)"
            />
            <q-btn
              flat
              no-caps
              color="negative"
              icon="mdi-delete"
              :label="t('common.delete')"
              @click="askDelete(props.row)"
            />
          </template>
        </ResponsiveTableCard>
      </template>
    </q-table>

    <div class="admin-actions-bar">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('news.create')"
        class="admin-actions-bar__button"
        @click="openCreate"
      />
    </div>

    <NewsFormDialog v-model="formOpen" :pilgrimage-id="pilgrimageId" :news="editTarget" @saved="fetchList" />

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('news.deleteTitle') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('news.deleteConfirm', { title: deleteTarget?.title ?? '' }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="busy"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.admin-actions-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  background: var(--q-background);
  padding: 8px 0;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.admin-actions-bar__button {
  min-height: 44px;
}

@media (max-width: 599px) {
  .admin-actions-bar__button {
    width: 100%;
  }
}
</style>
