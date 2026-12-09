<script setup lang="ts">
/**
 * Kontakty aktywnej pielgrzymki - odpowiednik zakładki „Kontakt" u pielgrzyma.
 * Edycja przez PersonFormDialog (ta sama książka kontaktów co w Uczestnikach);
 * w podglądzie lista jest tylko do odczytu.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { Person } from '@ordynariat/shared'
import PersonFormDialog from '@/components/content/PersonFormDialog.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'

const { t } = useI18n()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()

const readOnly = computed(() => viewMode.isPreview || !session.canEdit)

const people = ref<Person[]>([])
const loading = ref(false)
const error = ref('')
const dialogOpen = ref(false)
const editing = ref<Person | null>(null)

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
    const result = await adminRepos.people.listPage(id, { perPage: 100 })
    if (current !== requestId) return
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    people.value = result.data.items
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

    <q-list v-else separator>
      <q-item
        v-for="person in people"
        :key="person.id"
        :data-testid="`admin-contacts-item-${person.id}`"
        class="contacts-row"
      >
        <q-item-section>
          <q-item-label class="text-weight-bold">{{ person.name }}</q-item-label>
          <q-item-label v-if="person.role" caption>{{ person.role }}</q-item-label>
          <q-item-label v-if="person.phone">{{ person.phone }}</q-item-label>
          <q-item-label v-if="person.email">{{ person.email }}</q-item-label>
        </q-item-section>
        <q-item-section v-if="!readOnly" side>
          <q-btn
            flat
            round
            no-caps
            icon="mdi-pencil-outline"
            class="contacts-touch"
            :aria-label="`${t('contacts.edit')}: ${person.name}`"
            :data-testid="`admin-contacts-edit-${person.id}`"
            @click="openEdit(person)"
          />
        </q-item-section>
      </q-item>
    </q-list>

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
