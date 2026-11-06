<script setup lang="ts">
/**
 * Lista pieśni aktywnej pielgrzymki (E3-08) - filtry, publikacja, usuwanie.
 * Edycja i tworzenie w `SongFormDialog`.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import { canPublishContent } from '@ordynariat/shared'
import type { Song } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import SongFormDialog from '@/components/content/SongFormDialog.vue'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions } = useResponsiveTable()
const pagination = ref({ page: 1, rowsPerPage: rowsPerPage.value, sortBy: '', descending: false })

const items = ref<Song[]>([])
const loading = ref(false)
const error = ref('')
const categoryFilter = ref<string | null>(null)
const statusFilter = ref<'published' | 'draft' | null>(null)

const formOpen = ref(false)
const editTarget = ref<Song | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<Song | null>(null)
const busyId = ref('')

const categories = computed(
  () => [...new Set(items.value.map((s) => s.category).filter(Boolean))] as string[],
)

const statusOptions = computed(() => [
  { label: t('songs.published'), value: 'published' as const },
  { label: t('songs.draft'), value: 'draft' as const },
])

const filtered = computed(() => {
  let rows = items.value
  if (categoryFilter.value) rows = rows.filter((s) => s.category === categoryFilter.value)
  if (statusFilter.value === 'published') rows = rows.filter((s) => s.isPublished)
  if (statusFilter.value === 'draft') rows = rows.filter((s) => !s.isPublished)
  return rows
})

const columns = computed(() => [
  { name: 'title', label: t('songs.songTitle'), field: 'title', align: 'left' as const },
  { name: 'category', label: t('songs.category'), field: 'category', align: 'left' as const },
  { name: 'status', label: t('songs.status'), field: 'isPublished', align: 'left' as const },
  { name: 'lines', label: t('songs.lines'), field: 'lines', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const statusLabel = (row: Song): string => (row.isPublished ? t('songs.published') : t('songs.draft'))

/** Czy proweniencja pozwala opublikować rekord (ADR-0018). */
const canPublish = (row: Song): boolean => canPublishContent(row.provenance)

const fetchList = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    // Panel nie korzysta z cache treści - po imporcie rejestru lista musi być świeża.
    const result = await session.repos.songs.listPage(pilgrimageId.value)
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

const openEdit = (row: Song): void => {
  editTarget.value = row
  formOpen.value = true
}

/** Publikacja/wycofanie - jedna flaga `isPublished`. */
const togglePublish = async (row: Song): Promise<void> => {
  busyId.value = row.id
  try {
    const result = await session.repos.songs.update(
      row.id,
      { isPublished: !row.isPublished },
      { expectedUpdatedAt: row.updatedAt },
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    const index = items.value.findIndex((s) => s.id === row.id)
    if (index >= 0) items.value[index] = result.data
    Notify.create({
      type: 'positive',
      message: row.isPublished ? t('songs.unpublishedDone') : t('songs.publishedDone'),
    })
  } finally {
    busyId.value = ''
  }
}

const askDelete = (row: Song): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  busyId.value = target.id
  try {
    const result = await session.repos.songs.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    items.value = items.value.filter((s) => s.id !== target.id)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('common.deleted') })
  } finally {
    busyId.value = ''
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
    <p class="text-caption text-grey-9 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <div class="row q-col-gutter-sm q-mb-md items-center">
      <div class="col-6 col-md-4">
        <q-select
          v-model="categoryFilter"
          :options="categories"
          :label="t('songs.category')"
          outlined
          dense
          clearable
        />
      </div>
      <div class="col-6 col-md-4">
        <q-select
          v-model="statusFilter"
          :options="statusOptions"
          emit-value
          map-options
          :label="t('songs.status')"
          outlined
          dense
          clearable
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchList" />
      </template>
    </q-banner>

    <q-table
      v-model:pagination="pagination"
      separator="horizontal"
      :rows="filtered"
      :columns="columns"
      row-key="id"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      data-testid="admin-songs-list"
      :no-data-label="t('songs.empty')"
    >
      <template #body-cell-status="props">
        <q-td :props="props">
          <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
            {{ statusLabel(props.row) }}
          </q-badge>
          <q-badge v-if="!canPublish(props.row)" color="warning" text-color="black" class="q-ml-sm">
            {{ t('common.requiresReview') }}
            <q-tooltip>{{ t('common.requiresReviewHint') }}</q-tooltip>
          </q-badge>
        </q-td>
      </template>
      <template #body-cell-lines="props">
        <q-td :props="props">{{ props.row.lines.length }}</q-td>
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
            :icon="props.row.isPublished ? 'mdi-eye-off' : 'mdi-eye'"
            :aria-label="props.row.isPublished ? t('songs.unpublish') : t('songs.publish')"
            :disable="!props.row.isPublished && !canPublish(props.row)"
            :loading="busyId === props.row.id"
            data-testid="admin-song-publish"
            @click="togglePublish(props.row)"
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
    </q-table>

    <div class="admin-actions-bar">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('songs.create')"
        class="admin-actions-bar__button"
        @click="openCreate"
      />
    </div>

    <SongFormDialog v-model="formOpen" :pilgrimage-id="pilgrimageId" :song="editTarget" @saved="fetchList" />

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('common.delete') }}</div>
        </q-card-section>
        <q-card-section>{{ t('common.confirm') }}: {{ deleteTarget?.title }}</q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="Boolean(busyId)"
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
  background: var(--q-surface);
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
