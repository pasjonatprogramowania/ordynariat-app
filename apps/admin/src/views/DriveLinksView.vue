<script setup lang="ts">
/**
 * Dysk - linki do zasobów zewnętrznych per grupa (ADR-0068). Lista pielgrzymki aktywnej w kontekście;
 * tworzenie i edycja w `DriveLinkFormDialog`. Zapis wymaga roli, którą API też wymaga.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import ReorderList, { type ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import type { DriveLink, Group } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { moveItem, nextSortOrder, persistSortOrder, sortByOrder } from '@/utils/reorder'
import DriveLinkFormDialog from '@/components/drive/DriveLinkFormDialog.vue'

const { t } = useI18n()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
/** Opiekun i podgląd pielgrzyma: tylko odczyt. */
const canEdit = computed(() => session.canEdit && !viewMode.isPreview)
const pilgrimageId = computed(() => context.activeId)
const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

type DriveLinkItem = DriveLink & ReorderItem

const links = ref<DriveLink[]>([])
const groups = ref<Group[]>([])
const selectedIds = ref<string[]>([])
const loading = ref(false)
const reorderBusy = ref(false)
const error = ref('')
const formOpen = ref(false)
const formTarget = ref<DriveLink | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<DriveLink | null>(null)
const bulkOpen = ref(false)
const bulkDone = ref(0)
const busy = ref(false)

const reorderItems = computed<DriveLinkItem[]>(() =>
  links.value.map((link) => ({ ...link, label: link.description })),
)

const allSelected = computed(() => links.value.length > 0 && selectedIds.value.length === links.value.length)

const groupName = (id: string): string => groups.value.find((group) => group.id === id)?.name ?? '—'

/** Domena pokazana przy linku - admin widzi, dokąd prowadzi adres. */
const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

const toggleOne = (id: string, on: boolean): void => {
  selectedIds.value = on ? [...selectedIds.value, id] : selectedIds.value.filter((x) => x !== id)
}

/** „Zaznacz wszystkie” obejmuje wyłącznie załadowane wiersze. */
const toggleAll = (on: boolean): void => {
  selectedIds.value = on ? links.value.map((link) => link.id) : []
}

const fetchAll = async (silent = false): Promise<void> => {
  if (!pilgrimageId.value) return
  if (!silent) loading.value = true
  error.value = ''
  selectedIds.value = []
  try {
    const [linksResult, groupsResult] = await Promise.all([
      adminRepos.driveLinks.list(pilgrimageId.value, {
        fresh: true,
        cacheScope: session.userId ?? undefined,
      }),
      adminRepos.groups.listPage(pilgrimageId.value, { perPage: 200 }),
    ])
    if (!linksResult.ok) {
      error.value = linksResult.error.message || t('common.error')
      return
    }
    links.value = sortByOrder(linksResult.data, (a, b) => a.description.localeCompare(b.description, 'pl'))
    if (groupsResult.ok) groups.value = groupsResult.data.items
  } finally {
    if (!silent) loading.value = false
  }
}

const onMove = async (id: string, toIndex: number): Promise<void> => {
  if (!canEdit.value || reorderBusy.value) return
  const prev = links.value
  const next = moveItem(prev, id, toIndex)
  if (next.every((item, index) => item.id === prev[index]?.id)) return
  links.value = next
  reorderBusy.value = true
  try {
    const result = await persistSortOrder(prev, next, (itemId, sortOrder, expectedUpdatedAt) =>
      adminRepos.driveLinks.update(itemId, { sortOrder }, { expectedUpdatedAt }),
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('reorder.failed'), position: 'top' })
      await fetchAll(true)
      return
    }
    Notify.create({ type: 'positive', message: t('reorder.saved'), position: 'top' })
    await fetchAll(true)
  } finally {
    reorderBusy.value = false
  }
}

const openCreate = (): void => {
  formTarget.value = null
  formOpen.value = true
}

const openEdit = (link: DriveLink): void => {
  formTarget.value = link
  formOpen.value = true
}

const onSaved = async (): Promise<void> => {
  Notify.create({ type: 'positive', message: t('driveLinks.saved'), position: 'top' })
  await fetchAll()
}

const askDelete = (link: DriveLink): void => {
  deleteTarget.value = link
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  busy.value = true
  try {
    const result = await adminRepos.driveLinks.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error'), position: 'top' })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('driveLinks.removed'), position: 'top' })
    await fetchAll()
  } finally {
    busy.value = false
  }
}

/** Zbiorcze usunięcie: pętla bez wersji; błędy części pozycji → komunikat i przeładowanie. */
const confirmBulkDelete = async (): Promise<void> => {
  const targets = links.value.filter((link) => selectedIds.value.includes(link.id))
  if (targets.length === 0) return
  busy.value = true
  bulkDone.value = 0
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.driveLinks.remove(target.id)
      if (!result.ok) failed += 1
      bulkDone.value += 1
    }
    bulkOpen.value = false
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }), position: 'top' })
    } else {
      Notify.create({
        type: 'positive',
        message: t('bulk.deletedOk', { count: targets.length }),
        position: 'top',
      })
    }
    await fetchAll()
  } finally {
    busy.value = false
  }
}

watch(pilgrimageId, () => void fetchAll())

onMounted(async () => {
  await context.load()
  await fetchAll()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md" role="alert">{{ error }}</q-banner>

    <div v-if="canEdit" class="row items-center q-gutter-sm q-mb-md">
      <q-checkbox
        :model-value="allSelected"
        :label="t('common.selectAll')"
        class="drive-admin-action"
        data-testid="drive-admin-select-all"
        @update:model-value="toggleAll(Boolean($event))"
      />
    </div>

    <p v-if="!loading && !links.length && !error" class="text-grey-7" data-testid="drive-admin-empty">
      {{ t('driveLinks.empty') }}
    </p>

    <template v-else>
      <p
        v-if="canEdit && links.length > 1"
        class="text-body2 text-grey-7 q-mb-sm"
        data-testid="drive-admin-reorder-hint"
      >
        {{ t('reorder.hint') }}
      </p>
      <ReorderList
        :items="reorderItems"
        test-id-prefix="drive-admin-reorder"
        row-test-id="drive-admin-row"
        row-class="drive-admin-row"
        separator
        :readonly="!canEdit"
        :disabled="reorderBusy"
        :move-up-label="(item: DriveLinkItem) => t('reorder.moveUp', { title: item.label })"
        :move-down-label="(item: DriveLinkItem) => t('reorder.moveDown', { title: item.label })"
        @move="onMove"
      >
        <template v-if="canEdit" #prepend="{ item }">
          <q-checkbox
            :model-value="selectedIds.includes(item.id)"
            :aria-label="item.description"
            class="drive-admin-action"
            data-testid="drive-admin-select"
            @update:model-value="toggleOne(item.id, Boolean($event))"
          />
        </template>
        <template #default="{ item }">
          <div class="drive-admin-info">
            <div class="text-weight-bold">{{ item.description }}</div>
            <div class="text-caption text-grey-7">{{ hostOf(item.url) }}</div>
            <div class="drive-admin-groups">
              <span v-if="!item.groups.length" class="drive-admin-chip">{{ t('driveLinks.allGroups') }}</span>
              <span v-for="id in item.groups" :key="id" class="drive-admin-chip">{{ groupName(id) }}</span>
            </div>
          </div>
        </template>
        <template v-if="canEdit" #actions="{ item }">
          <div class="drive-admin-buttons">
            <q-btn
              flat
              no-caps
              icon="mdi-pencil-outline"
              :label="t('common.edit')"
              class="drive-admin-action"
              :aria-label="`${t('common.edit')}: ${item.description}`"
              data-testid="drive-admin-edit"
              @click="openEdit(item)"
            />
            <q-btn
              flat
              no-caps
              icon="mdi-delete-outline"
              :label="t('common.delete')"
              color="negative"
              class="drive-admin-action"
              :aria-label="`${t('common.delete')}: ${item.description}`"
              data-testid="drive-admin-delete"
              @click="askDelete(item)"
            />
          </div>
        </template>
      </ReorderList>
    </template>

    <div v-if="canEdit" class="utd-admin-bar">
      <q-btn
        color="primary"
        unelevated
        no-caps
        icon="mdi-plus"
        class="utd-admin-bar__button drive-admin-action"
        :label="t('driveLinks.add')"
        data-testid="drive-admin-add"
        @click="openCreate"
      />
      <q-btn
        v-if="selectedIds.length > 0"
        outline
        color="negative"
        no-caps
        icon="mdi-delete-outline"
        class="utd-admin-bar__button drive-admin-action"
        :label="t('driveLinks.bulkDelete', { count: selectedIds.length })"
        data-testid="drive-admin-bulk-delete"
        @click="bulkOpen = true"
      />
    </div>
    <div v-if="canEdit" class="lt-md q-py-xl" aria-hidden="true" />

    <DriveLinkFormDialog
      v-model="formOpen"
      :pilgrimage-id="pilgrimageId"
      :target="formTarget"
      :groups="groups"
      :default-sort-order="nextSortOrder(links)"
      @saved="onSaved"
    />

    <q-dialog v-model="deleteOpen">
      <q-card class="drive-admin-dialog">
        <q-card-section class="text-subtitle1">{{ t('driveLinks.deleteTitle') }}</q-card-section>
        <q-card-section class="text-body2">{{ deleteTarget?.description }}</q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            no-caps
            :label="t('common.cancel')"
            class="drive-admin-action"
            @click="deleteOpen = false"
          />
          <q-btn
            color="negative"
            unelevated
            no-caps
            :label="t('common.delete')"
            :loading="busy"
            class="drive-admin-action"
            data-testid="drive-confirm-delete"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="bulkOpen">
      <q-card class="drive-admin-dialog">
        <q-card-section class="text-subtitle1">
          {{ t('driveLinks.bulkDeleteTitle', { count: selectedIds.length }) }}
        </q-card-section>
        <q-card-section v-if="busy" class="text-body2" data-testid="drive-bulk-progress">
          {{ t('driveLinks.bulkProgress', { done: bulkDone, total: selectedIds.length }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            no-caps
            :disable="busy"
            :label="t('common.cancel')"
            class="drive-admin-action"
            @click="bulkOpen = false"
          />
          <q-btn
            color="negative"
            unelevated
            no-caps
            :label="t('driveLinks.bulkDelete', { count: selectedIds.length })"
            :loading="busy"
            class="drive-admin-action"
            data-testid="drive-bulk-confirm"
            @click="confirmBulkDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.drive-admin-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.drive-admin-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  background: var(--q-surface);
  border: 1px solid var(--q-border);
  border-radius: 12px;
}
.drive-admin-info {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.drive-admin-groups {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}
.drive-admin-chip {
  padding: 2px 8px;
  border: 1px solid var(--q-border);
  border-radius: 12px;
  font-size: var(--fs-sm);
}
.drive-admin-buttons {
  display: flex;
  flex-shrink: 0;
}
.drive-admin-action {
  min-height: 44px;
  min-width: 44px;
}
.drive-admin-dialog {
  width: min(92vw, 400px);
  border-radius: 16px;
}
</style>
