<script setup lang="ts">
/**
 * Lista ogłoszeń aktywnej pielgrzymki.
 *
 * Panel nie korzysta z cache treści - po zapisie lista musi być świeża,
 * dlatego `listPage` (bez cache) zamiast publicznego `list`.
 * Tworzenie i edycja w `NewsFormDialog`.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { Group, NewsItem } from '@ordynariat/shared'
import { COLLECTIONS, apiBaseForPage, newsFormSchema } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import PilgrimNewsPreview from '@ordynariat/ui/PilgrimNewsPreview.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminClient, adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminChatStore } from '@/stores/chat'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useProgressiveList } from '@/composables/useProgressiveList'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import NewsFormDialog from '@/components/content/NewsFormDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import { downloadCsv, toCsv } from '@/utils/csv'
import { formatDayMonthYear as formatDate } from '@/utils/dates'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
const isPreview = computed(() => viewMode.isPreview)
/** Opiekun (ADR-0042) + podgląd pielgrzyma: read-only - akcje zapisu ukryte. */
const canEdit = computed(() => session.canEdit && !isPreview.value)
const canCreate = computed(() => session.isStaff && !isPreview.value)
const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const chat = useAdminChatStore()
/** ADR-0117: przy wyłączonym czacie pielgrzymki nie ma czego ogłaszać. */
const chatDisabled = computed(() => Boolean(context.active?.chatDisabled))
const announcing = ref<string | null>(null)
const preview = ref<NewsItem | null>(null)
const fileToken = ref('')

/** Podgląd aktualności: zdjęcie i załącznik ze storage albo z URL. */
const storedUrl = (item: NewsItem | null, field: 'image' | 'file'): string => {
  if (!item) return ''
  const base = apiBaseForPage(import.meta.env.VITE_PB_URL ?? '', globalThis.location?.origin ?? '')
  const filename = field === 'image' ? item.image : item.file
  if (filename && base) return buildFileUrl(base, COLLECTIONS.news, item.id, filename, fileToken.value)
  return (field === 'image' ? item.imageUrl : item.fileUrl) || ''
}
const previewImage = computed(() => storedUrl(preview.value, 'image'))
const previewFile = computed(() => storedUrl(preview.value, 'file'))
const cleanMediaUrl = (url: string): string => url.split(/[?#]/)[0] ?? ''
const isPreviewImage = (url: string): boolean => /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(cleanMediaUrl(url))
const isPreviewPdf = (url: string): boolean => /\.pdf$/i.test(cleanMediaUrl(url))

/**
 * Integracja Aktualności ↔ czat (Z-24/A): przypina ogłoszenie w pokoju
 * pielgrzymki i wysyła wiadomość z linkiem do listy aktualności.
 */
const announceOnChat = async (row: NewsItem): Promise<void> => {
  announcing.value = row.id
  try {
    if (!chat.rooms.length) await chat.loadRooms()
    const room = chat.rooms.find((r) => r.roomType === 'pilgrimage')
    if (!room) {
      Notify.create({ type: 'warning', message: t('news.announceNoRoom') })
      return
    }
    const link = `${window.location.origin}/aktualnosci?news=${row.id}`
    const text = [row.title, row.excerpt || row.body.slice(0, 140), link].join('\n')
    const message = await chat.sendText(room.id, text)
    if (!message.ok) throw new Error(message.error?.message)
    await chat.createPin(room.id, {
      kind: 'announcement',
      title: row.title,
      body: row.excerpt || row.body.slice(0, 200),
      expiresPreset: '7d',
      message: message.data.id,
    })
    Notify.create({ type: 'positive', message: t('news.announceSent') })
  } catch {
    Notify.create({ type: 'negative', message: t('news.announceFailed') })
  } finally {
    announcing.value = null
  }
}

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: rowsPerPage.value,
  rowsNumber: 0,
  sortBy: 'publishedAt',
  descending: true,
})

const items = ref<NewsItem[]>([])
const { visibleItems, setSentinel, hasMore, reset: resetProgressive } = useProgressiveList(items)
/** Podgląd pielgrzyma: tylko treści opublikowane. */
const publishedNews = computed(() => items.value.filter((item) => item.isPublished))
const total = ref(0)
const selected = ref<NewsItem[]>([])
/** „Zaznacz wszystkie" — tylko załadowane wiersze (jak w Uczestnikach). */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})
const loading = ref(false)
const error = ref('')
const formOpen = ref(false)
const editTarget = ref<NewsItem | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<NewsItem | null>(null)
const busy = ref(false)
/** Akcje zbiorcze: każdy start spod QDialoga z liczbą; pętle bez expectedUpdatedAt. */
const bulkDeleteOpen = ref(false)
const bulkPublishOpen = ref(false)
const moveOpen = ref(false)
const bulkBusy = ref(false)
const moveTitle = computed(
  () => `${t('bulk.moveTitle')} — ${t('bulk.selected', { count: selected.value.length })}`,
)

const columns = computed(() => [
  { name: 'title', label: t('news.titleField'), field: 'title', align: 'left' as const, sortable: true },
  {
    name: 'publishedAt',
    label: t('news.publishedAt'),
    field: 'publishedAt',
    align: 'left' as const,
    sortable: true,
  },
  { name: 'status', label: t('news.status'), field: 'isPublished', align: 'left' as const },
  { name: 'author', label: t('news.author'), field: 'authorName', align: 'left' as const },
  { name: 'actions', label: t('news.actions'), field: 'id', align: 'right' as const },
])

/** Sortowanie trafia do serwera, nie do q-table (PR-05). */
const sortParam = (): string | undefined => {
  const sortBy = pagination.value.sortBy
  if (!sortBy) return undefined
  const field = sortBy === 'publishedAt' ? 'published_at' : sortBy
  return `${pagination.value.descending ? '-' : ''}${field}`
}

const fetchList = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  // Przeładowanie/filtr resetuje zaznaczenie (select-all = załadowane wiersze).
  selected.value = []
  resetProgressive()
  try {
    const tokenPromise =
      typeof adminClient.ensureFileToken === 'function'
        ? adminClient.ensureFileToken().catch(() => '')
        : Promise.resolve('')
    const load = () =>
      adminRepos.news.listPage(pilgrimageId.value, {
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        ...(sortParam() ? { sort: sortParam() } : {}),
      })
    let [result, nextFileToken] = await Promise.all([load(), tokenPromise])
    fileToken.value = nextFileToken
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    const totalPages = result.data.totalPages ?? 0
    if (pagination.value.page > totalPages && totalPages > 0) {
      pagination.value.page = totalPages
      result = await load()
      if (!result.ok) {
        error.value = result.error.message || t('common.error')
        return
      }
    }
    items.value = result.data.items
    total.value = result.data.totalItems ?? result.data.items.length
    pagination.value.page = result.data.page ?? pagination.value.page
    pagination.value.rowsNumber = result.data.totalItems ?? result.data.items.length
  } finally {
    loading.value = false
  }
}

const onRequest = (props: {
  pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }
}): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  void fetchList()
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
    const result = await adminRepos.news.remove(target.id)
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

/** Zbiorcze usuwanie: QDialog z liczbą, pętla, błędy cząstkowe → Notify + reload + clear. */
const askBulkDelete = (): void => {
  bulkDeleteOpen.value = true
}

const confirmBulkDelete = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.news.remove(target.id)
      if (!result.ok) failed += 1
    }
    bulkDeleteOpen.value = false
    if (failed > 0) Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    else Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: targets.length }) })
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/** Przenoszenie: MoveDialog (tytuł z liczbą) jest potwierdzeniem, pętla update bez wersji. */
const onMoveSave = async (targetPilgrimageId: string): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0 || !targetPilgrimageId) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.news.update(target.id, { pilgrimage: targetPilgrimageId })
      if (!result.ok) failed += 1
    }
    if (failed > 0) Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    else Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: targets.length }) })
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/** Zbiorcza publikacja: QDialog z liczbą, pętla update { isPublished: true }. */
const askBulkPublish = (): void => {
  bulkPublishOpen.value = true
}

const confirmBulkPublish = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.news.update(target.id, { isPublished: true })
      if (!result.ok) failed += 1
    }
    bulkPublishOpen.value = false
    if (failed > 0) Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    else Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: targets.length }) })
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza ogłoszenia (bez załączników - tylko linki tekstowe). */
const importOpen = ref(false)
/** Grupy pielgrzymki do kolumny „Grupy” (nazwy, nie ID) w imporcie i eksporcie. */
const groups = ref<Group[]>([])

const loadGroups = async (): Promise<void> => {
  const result = await adminRepos.groups.list(pilgrimageId.value)
  groups.value = result.ok ? result.data : []
}

/** Nazwy grup po przecinku → ID; nieznane nazwy wracają do komunikatu wiersza. */
const resolveGroups = (text: string): { ids: string[]; unknown: string[] } => {
  const ids: string[] = []
  const unknown: string[] = []
  for (const part of text
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)) {
    const found = groups.value.find((g) => g.name.trim().toLowerCase() === part.toLowerCase())
    if (found) ids.push(found.id)
    else unknown.push(part)
  }
  return { ids, unknown }
}

const importColumns = computed(() => [
  { key: 'title', label: t('news.titleField'), required: true, format: 'tekst' },
  { key: 'body', label: t('news.body'), required: true, format: 'tekst' },
  { key: 'excerpt', label: t('news.excerpt'), required: false, format: 'tekst' },
  {
    key: 'groups',
    label: t('news.groups'),
    required: false,
    format: 'nazwy grup po przecinku (opcjonalnie)',
  },
])

const importExampleRow = ['Zmiana godziny wyjazdu', 'Wyjazd o 6:00 rano spod kościoła.', 'Wyjazd o 6:00', '']

const buildNewsPayload = (row: Record<string, string>) => ({
  pilgrimage: pilgrimageId.value,
  title: (row.title ?? '').trim(),
  body: (row.body ?? '').trim(),
  excerpt: (row.excerpt ?? '').trim() || undefined,
  groups: resolveGroups(row.groups ?? '').ids,
  isPublished: false,
})

const validateImportRow = (row: Record<string, string>): string | null => {
  const { unknown } = resolveGroups(row.groups ?? '')
  if (unknown.length > 0) return t('news.importUnknownGroups', { names: unknown.join(', ') })
  const result = newsFormSchema.safeParse(buildNewsPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const result = await adminRepos.news.create(buildNewsPayload(row))
  if (result.ok) return { ok: true }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  await fetchList()
}

/* ------------------------- eksport CSV ------------------------- */

/** Eksport w formacie importu (`;`, BOM, CRLF) - odwrotność importRow. */
const exportNews = async (): Promise<void> => {
  const result = await adminRepos.news.listPage(pilgrimageId.value, {
    page: 1,
    perPage: 500,
    sort: '-published_at',
  })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.items.map((item) => ({
      title: item.title,
      body: item.body,
      excerpt: item.excerpt ?? '',
      groups: item.groups
        .map((id) => groups.value.find((g) => g.id === id)?.name ?? '')
        .filter(Boolean)
        .join(', '),
    })),
    importColumns.value.map((column) => ({ key: column.key, label: column.label })),
  )
  const saved = await downloadCsv(`ogloszenia-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('common.csvUnavailable') })
    return
  }
  Notify.create({
    type: 'positive',
    message: t('participants.exported', { count: result.data.items.length }),
  })
}

watch(pilgrimageId, () => resetProgressive())

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await loadGroups()
  await fetchList()
})

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchList()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchList" />
      </template>
    </q-banner>

    <template v-if="!isPreview">
      <div v-if="isGrid" class="row items-center justify-between q-gutter-sm q-mb-sm">
        <q-checkbox
          v-model="allSelected"
          :label="t('common.selectAll')"
          data-testid="admin-news-select-all"
          style="min-width: 44px; min-height: 44px"
        />
        <AdminMobileSort
          :columns="columns"
          :sort-by="pagination.sortBy"
          :descending="pagination.descending"
          @change="
            (s) =>
              onRequest({
                pagination: { ...pagination, page: 1, sortBy: s.sortBy, descending: s.descending },
              })
          "
        />
      </div>

      <BulkActionsBar
        v-if="canEdit"
        :count="selected.length"
        show-assign
        :assign-label="t('bulk.assign')"
        show-publish
        :publish-label="t('bulk.publish')"
        @delete="askBulkDelete"
        @assign="moveOpen = true"
        @publish="askBulkPublish"
      />

      <div class="utd-admin-bar">
        <q-btn
          v-if="canCreate"
          color="primary"
          no-caps
          icon="mdi-plus"
          :label="t('news.create')"
          class="utd-admin-bar__button"
          data-testid="admin-news-create"
          @click="openCreate"
        />
        <div class="utd-admin-bar__io">
          <q-btn
            v-if="canEdit"
            outline
            color="primary"
            no-caps
            icon="mdi-upload"
            :label="t('common.import')"
            class="utd-admin-bar__button"
            data-testid="admin-news-import-open"
            style="min-height: 44px"
            @click="importOpen = true"
          />
          <q-btn
            outline
            color="primary"
            no-caps
            icon="mdi-download"
            :label="t('common.export')"
            class="utd-admin-bar__button"
            data-testid="admin-news-export"
            style="min-height: 44px"
            @click="exportNews"
          />
        </div>
      </div>

      <q-table
        v-model:pagination="pagination"
        v-model:selected="selected"
        separator="horizontal"
        :rows="visibleItems"
        :columns="columns"
        row-key="id"
        selection="multiple"
        :grid="isGrid"
        :rows-per-page-options="rowsPerPageOptions"
        :rows-number="total"
        :loading="loading"
        binary-state-sort
        data-testid="admin-news-list"
        :no-data-label="t('news.empty')"
        @request="onRequest"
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
        <template #body-cell-author="props">
          <q-td :props="props">{{ props.row.authorName ?? '—' }}</q-td>
        </template>
        <template #body-cell-actions="props">
          <q-td :props="props" class="text-right">
            <q-btn
              flat
              no-caps
              icon="mdi-eye-outline"
              :label="t('news.preview')"
              style="min-height: 44px"
              data-testid="admin-news-preview"
              @click="preview = props.row"
            />
            <q-btn
              v-if="canCreate && !chatDisabled"
              flat
              no-caps
              icon="mdi-bullhorn-outline"
              :label="t('news.announceOnChat')"
              style="min-height: 44px"
              data-testid="admin-news-announce"
              :loading="announcing === props.row.id"
              @click="announceOnChat(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-pencil"
              :label="t('common.edit')"
              style="min-height: 44px"
              @click="openEdit(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              style="min-height: 44px"
              @click="askDelete(props.row)"
            />
          </q-td>
        </template>
        <template #item="props">
          <ResponsiveTableCard :title="props.row.title">
            <template #select>
              <q-checkbox v-model="props.selected" dense style="min-width: 44px; min-height: 44px" />
            </template>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('news.publishedAt') }}</span>
              <span class="rtc-value">{{ formatDate(props.row.publishedAt) }}</span>
            </div>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('news.author') }}</span>
              <span class="rtc-value">{{ props.row.authorName ?? '—' }}</span>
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
                icon="mdi-eye-outline"
                :label="t('news.preview')"
                data-testid="admin-news-preview"
                @click="preview = props.row"
              />
              <q-btn
                v-if="canCreate && !chatDisabled"
                flat
                no-caps
                icon="mdi-bullhorn-outline"
                :label="t('news.announceOnChat')"
                data-testid="admin-news-announce"
                :loading="announcing === props.row.id"
                @click="announceOnChat(props.row)"
              />
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="primary"
                icon="mdi-pencil"
                :label="t('common.edit')"
                @click="openEdit(props.row)"
              />
              <q-btn
                v-if="canEdit"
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

      <div v-if="hasMore" :ref="setSentinel" aria-hidden="true" class="q-mt-sm">
        <q-skeleton type="rect" height="56px" />
      </div>

      <MoveDialog v-model="moveOpen" :title="moveTitle" @save="onMoveSave" />

      <q-dialog v-model="bulkDeleteOpen" persistent data-testid="admin-news-bulk-delete">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
          </q-card-section>
          <q-card-section>
            {{ t('bulk.deleteConfirm', { count: selected.length }) }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkDeleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="bulkBusy"
              data-testid="admin-news-bulk-delete-confirm"
              @click="confirmBulkDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="bulkPublishOpen" persistent data-testid="admin-news-bulk-publish">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.publish') }}</div>
          </q-card-section>
          <q-card-section>
            {{ t('bulk.selected', { count: selected.length }) }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkPublishOpen = false" />
            <q-btn
              color="primary"
              no-caps
              :label="t('bulk.publish')"
              :loading="bulkBusy"
              data-testid="admin-news-bulk-publish-confirm"
              @click="confirmBulkPublish"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <div class="lt-md q-py-xl" aria-hidden="true" />

      <q-dialog
        :model-value="Boolean(preview)"
        data-testid="admin-news-preview-dialog"
        @update:model-value="
          (v) => {
            if (!v) preview = null
          }
        "
      >
        <q-card style="width: min(94vw, 640px); max-height: 90vh">
          <q-card-section class="row items-center justify-between">
            <div class="text-h6">{{ preview?.title }}</div>
            <q-btn flat round icon="mdi-close" aria-label="Zamknij" @click="preview = null" />
          </q-card-section>
          <q-separator />
          <q-card-section class="q-gutter-y-sm" style="overflow: auto">
            <div class="text-caption text-grey-7">
              {{ preview?.isPublished ? t('news.published') : t('news.draft') }} ·
              {{ formatDate(preview?.publishedAt ?? '') }} · {{ preview?.authorName || '—' }}
            </div>
            <img
              v-if="previewImage"
              :src="previewImage"
              alt=""
              style="max-width: 100%; border-radius: 12px"
            />
            <p v-if="preview?.excerpt" class="text-body2 q-my-none">{{ preview.excerpt }}</p>
            <p class="text-body2 q-my-none" style="white-space: pre-wrap">{{ preview?.body }}</p>
            <template v-if="previewFile">
              <img
                v-if="isPreviewImage(previewFile)"
                :src="previewFile"
                alt="Załącznik"
                style="max-width: 100%; border-radius: 12px"
              />
              <iframe
                v-else-if="isPreviewPdf(previewFile)"
                :src="previewFile"
                title="Podgląd załącznika PDF"
                style="width: 100%; height: 60vh; border: 0; border-radius: 12px"
              />
              <a v-else :href="previewFile" target="_blank" rel="noopener noreferrer" class="text-primary">
                {{ t('news.storedFile') }}
              </a>
            </template>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.close')" @click="preview = null" />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <NewsFormDialog
        v-model="formOpen"
        :pilgrimage-id="pilgrimageId"
        :news="editTarget"
        @saved="fetchList"
      />

      <ImportDialog
        v-model="importOpen"
        :title="t('news.title')"
        template-filename="ogloszenia-wzor.csv"
        :columns="importColumns"
        :example-row="importExampleRow"
        :validate-row="validateImportRow"
        :import-row="importImportRow"
        @imported="onImported"
      />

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
    </template>

    <template v-else>
      <PilgrimNewsPreview
        :items="publishedNews"
        :resolve-image-src="(item) => storedUrl(item, 'image') || undefined"
        :resolve-file-href="(item) => storedUrl(item, 'file') || undefined"
        :loading="loading"
        :empty-title="t('news.empty')"
      />
    </template>
  </div>
</template>
