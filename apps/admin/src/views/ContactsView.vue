<script setup lang="ts">
/**
 * Kontakty aktywnej pielgrzymki - odpowiednik zakładki „Kontakt" u pielgrzyma.
 * Edycja przez PersonFormDialog (ta sama książka kontaktów co w Uczestnikach);
 * w podglądzie lista jest tylko do odczytu.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import ReorderList, { type ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import type { Person } from '@ordynariat/shared'
import PersonFormDialog from '@/components/content/PersonFormDialog.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { moveItem, nextSortOrder, persistSortOrder, sortByOrder } from '@/utils/reorder'

const { t } = useI18n()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()

const readOnly = computed(() => viewMode.isPreview || !session.canEdit)

type PersonItem = Person & ReorderItem

const people = ref<Person[]>([])
const loading = ref(false)
const reorderBusy = ref(false)
const error = ref('')
const dialogOpen = ref(false)
const editing = ref<Person | null>(null)

const reorderItems = computed<PersonItem[]>(() =>
  people.value.map((person) => ({ ...person, label: person.name })),
)

/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const load = async (): Promise<void> => {
  const current = ++requestId
  const id = context.activeId
  if (!id) {
    people.value = []
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  try {
    const result = await adminRepos.people.listPage(id, { perPage: 100, sort: 'sort_order,name' })
    if (current !== requestId) return
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    people.value = sortByOrder(result.data.items, (a, b) => a.name.localeCompare(b.name, 'pl'))
  } finally {
    if (current === requestId) loading.value = false
  }
}

const pilgrimageId = computed(() => context.activeId)

const openCreate = (): void => {
  editing.value = null
  dialogOpen.value = true
}

const openEdit = (person: Person): void => {
  editing.value = person
  dialogOpen.value = true
}

const onMove = async (id: string, toIndex: number): Promise<void> => {
  if (readOnly.value || reorderBusy.value) return
  const prev = people.value
  const next = moveItem(prev, id, toIndex)
  if (next.every((item, index) => item.id === prev[index]?.id)) return
  people.value = next
  reorderBusy.value = true
  try {
    const result = await persistSortOrder(prev, next, (itemId, sortOrder, expectedUpdatedAt) =>
      adminRepos.people.update(itemId, { sortOrder }, { expectedUpdatedAt }),
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('reorder.failed'), position: 'top' })
      await load()
      return
    }
    Notify.create({ type: 'positive', message: t('reorder.saved'), position: 'top' })
    await load()
  } finally {
    reorderBusy.value = false
  }
}

watch(
  pilgrimageId,
  () => {
    // Kontakty poprzedniej pielgrzymki znikają od razu, zanim przyjdzie nowa lista (bez edycji w złym kontekście).
    people.value = []
    editing.value = null
    dialogOpen.value = false
    void load()
  },
  { immediate: true },
)
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-contacts">
    <div class="text-h6 q-mb-sm">{{ t('contacts.title') }}</div>
    <p class="text-body2 q-mb-md">{{ t('contacts.hint') }}</p>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="load" />
      </template>
    </q-banner>

    <ListSkeleton v-if="loading && !people.length" :rows="3" />

    <div v-else-if="!loading && !people.length && !error" data-testid="admin-contacts-empty">
      <EmptyState icon="mdi-account-outline" :title="t('contacts.empty')" />
    </div>

    <template v-else>
      <p
        v-if="!readOnly && people.length > 1"
        class="text-body2 text-grey-7 q-mb-sm"
        data-testid="admin-contacts-reorder-hint"
      >
        {{ t('reorder.hint') }}
      </p>
      <ReorderList
        :items="reorderItems"
        test-id-prefix="admin-contacts-reorder"
        separator
        :readonly="readOnly"
        :disabled="reorderBusy"
        :move-up-label="(item: PersonItem) => t('reorder.moveUp', { title: item.label })"
        :move-down-label="(item: PersonItem) => t('reorder.moveDown', { title: item.label })"
        @move="onMove"
      >
        <template #default="{ item }">
          <div :data-testid="`admin-contacts-item-${item.id}`" class="contacts-row">
            <q-item-label class="text-weight-bold">{{ item.name }}</q-item-label>
            <q-item-label v-if="item.role" caption>{{ item.role }}</q-item-label>
            <q-item-label v-if="item.phone">{{ item.phone }}</q-item-label>
            <q-item-label v-if="item.email">{{ item.email }}</q-item-label>
          </div>
        </template>
        <template v-if="!readOnly" #actions="{ item }">
          <q-btn
            flat
            round
            no-caps
            icon="mdi-pencil-outline"
            class="contacts-touch"
            :aria-label="`${t('contacts.edit')}: ${item.name}`"
            :data-testid="`admin-contacts-edit-${item.id}`"
            @click="openEdit(item)"
          />
        </template>
      </ReorderList>
    </template>

    <div v-if="!readOnly" class="contacts-actions q-mt-md">
      <q-btn
        color="primary"
        no-caps
        class="full-width contacts-touch"
        icon="mdi-plus"
        :label="t('contacts.add')"
        :disable="!pilgrimageId"
        data-testid="admin-contacts-add"
        @click="openCreate"
      />
    </div>

    <PersonFormDialog
      v-if="pilgrimageId"
      v-model="dialogOpen"
      :pilgrimage-id="pilgrimageId"
      :person="editing"
      :default-sort-order="nextSortOrder(people)"
      lock-target
      @saved="load"
    />
  </div>
</template>

<style scoped>
/* Cel dotyku 44x44 px (AGENTS § 14.1); dolna akcja zostaje przy kciuku. */
.contacts-touch {
  min-width: 44px;
  min-height: 44px;
}

.contacts-actions {
  position: sticky;
  bottom: 0;
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
