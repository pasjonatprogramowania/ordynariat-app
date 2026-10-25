<script setup lang="ts">
/** Lista pielgrzymek organizatora (E3-06): filtr statusu, CRUD, archiwizacja. */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Notify } from 'quasar'
import type { Pilgrimage, PilgrimageStatus } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { PILGRIMAGE_STATUSES } from '@/utils/pilgrimages'
import PilgrimageFormDialog from '@/components/pilgrimages/PilgrimageFormDialog.vue'

const { t } = useI18n()
const router = useRouter()
const context = useAdminContextStore()
const session = useAdminSessionStore()

const statusFilter = ref<PilgrimageStatus | null>(null)
const formOpen = ref(false)
const editTarget = ref<Pilgrimage | null>(null)
const busyId = ref('')

/** Opcje filtra - tylko istniejące klucze (pilgrimages.statusLabel.*). */
const statusOptions = computed(() =>
  PILGRIMAGE_STATUSES.map((s) => ({ label: t(`pilgrimages.statusLabel.${s}`), value: s })),
)

const filtered = computed(() => {
  if (!statusFilter.value) return context.available
  return context.available.filter((p) => p.status === statusFilter.value)
})

const takenSlugs = computed(() => context.available.map((p) => p.slug))

const openCreate = (): void => {
  editTarget.value = null
  formOpen.value = true
}

const openEdit = (row: Pilgrimage): void => {
  editTarget.value = row
  formOpen.value = true
}

const openDetail = (row: Pilgrimage): void => {
  void router.push({ name: 'admin-pilgrimage', params: { id: row.id } })
}

const openParticipants = (row: Pilgrimage): void => {
  context.select(row.id)
  void router.push({ name: 'admin-participants', params: { id: row.id } })
}

const reload = async (): Promise<void> => {
  await context.load()
}

onMounted(() => {
  void reload()
})

/* ------------------------- archiwizacja ------------------------- */

const archiveOpen = ref(false)
const archiveTarget = ref<Pilgrimage | null>(null)

const askArchive = (row: Pilgrimage): void => {
  archiveTarget.value = row
  archiveOpen.value = true
}

const confirmArchive = async (): Promise<void> => {
  const target = archiveTarget.value
  if (!target) return
  busyId.value = target.id
  try {
    const result = await session.repos.pilgrimages.archive(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    archiveOpen.value = false
    Notify.create({ type: 'positive', message: t('pilgrimages.archived') })
    await reload()
  } finally {
    busyId.value = ''
  }
}

/* ------------------------- twarde usunięcie ------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<Pilgrimage | null>(null)
const deleteConfirm = ref('')

const askDelete = (row: Pilgrimage): void => {
  deleteTarget.value = row
  deleteConfirm.value = ''
  deleteOpen.value = true
}

/** Guzik aktywny tylko po przepisaniu nazwy (klucz validation.confirmation). */
const deleteMismatch = computed(() => deleteConfirm.value.trim() !== (deleteTarget.value?.name ?? ''))

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target || deleteMismatch.value) return
  busyId.value = target.id
  try {
    const result = await session.repos.pilgrimages.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('common.deleted') })
    await reload()
  } finally {
    busyId.value = ''
  }
}
</script>

<template>
  <q-page padding data-testid="admin-pilgrimages-list">
    <div class="row items-center q-mb-md q-gutter-sm">
      <h1 class="text-h5 q-my-none col">{{ t('pilgrimages.title') }}</h1>
      <q-btn
        color="primary"
        no-caps
        :label="t('pilgrimages.create')"
        data-testid="admin-pilgrimage-create"
        @click="openCreate"
      />
    </div>

    <q-banner v-if="context.error" dense class="bg-negative text-white q-mb-md">
      {{ context.error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="reload" />
      </template>
    </q-banner>

    <div class="row q-mb-md">
      <div class="col-12 col-md-4">
        <q-select
          v-model="statusFilter"
          :options="statusOptions"
          emit-value
          map-options
          :label="t('pilgrimages.statusFilter')"
          outlined
          dense
          clearable
        />
      </div>
    </div>

    <q-list v-if="!context.loading" bordered separator>
      <q-item v-for="p in filtered" :key="p.id" :data-testid="`admin-pilgrimage-row-${p.id}`">
        <q-item-section>
          <q-item-label>{{ p.name }}</q-item-label>
          <q-item-label caption>{{ p.startDate }} – {{ p.endDate }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-badge :color="p.id === context.activeId ? 'positive' : 'grey-6'">
            {{
              p.id === context.activeId ? t('pilgrimages.active') : t(`pilgrimages.statusLabel.${p.status}`)
            }}
          </q-badge>
        </q-item-section>
        <q-item-section side>
          <div class="row q-gutter-xs">
            <q-btn flat dense no-caps color="primary" :label="t('common.open')" @click="openDetail(p)" />
            <q-btn
              flat
              dense
              no-caps
              color="primary"
              :label="t('pilgrimages.participants')"
              @click="openParticipants(p)"
            />
            <q-btn flat dense round icon="mdi-pencil" :aria-label="t('common.edit')" @click="openEdit(p)" />
            <q-btn
              flat
              dense
              round
              icon="mdi-archive"
              :aria-label="t('pilgrimages.archive')"
              :loading="busyId === p.id"
              @click="askArchive(p)"
            />
            <q-btn
              flat
              dense
              round
              icon="mdi-delete"
              color="negative"
              :aria-label="t('pilgrimages.hardDelete')"
              :loading="busyId === p.id"
              @click="askDelete(p)"
            />
          </div>
        </q-item-section>
      </q-item>
    </q-list>

    <q-banner
      v-if="!context.loading && filtered.length === 0 && !context.error"
      dense
      class="bg-info text-white q-mt-md"
    >
      {{ t('pilgrimages.empty') }}
    </q-banner>

    <PilgrimageFormDialog
      v-model="formOpen"
      :pilgrimage="editTarget"
      :taken-slugs="takenSlugs"
      @saved="reload"
    />

    <q-dialog v-model="archiveOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('pilgrimages.archive') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('pilgrimages.archiveConfirm', { name: archiveTarget?.name }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="archiveOpen = false" />
          <q-btn
            color="primary"
            no-caps
            :label="t('common.confirm')"
            :loading="Boolean(archiveTarget && busyId === archiveTarget.id)"
            @click="confirmArchive"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('pilgrimages.hardDelete') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <p>{{ t('pilgrimages.deleteBlocked') }}</p>
          <p>{{ t('pilgrimages.hardDeleteConfirm', { name: deleteTarget?.name }) }}</p>
          <q-input
            v-model="deleteConfirm"
            :label="t('pilgrimages.name')"
            outlined
            dense
            :error="deleteConfirm.length > 0 && deleteMismatch"
            :error-message="t('validation.confirmation')"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :disable="deleteMismatch"
            :loading="Boolean(deleteTarget && busyId === deleteTarget.id)"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>
