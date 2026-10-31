<script setup lang="ts">
/**
 * Lista pielgrzymek - wybór kontekstu (E3-03) + CRUD organizatora (Z-12).
 * Dodawanie/edycja w dialogu, usuwanie z potwierdzeniem.
 */
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Notify } from 'quasar'
import type { Pilgrimage } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { formatDate } from '@/utils/dates'
import {
  PILGRIMAGE_STATUSES,
  pilgrimageFormDefaults,
  pilgrimageStatusKey,
  pilgrimageToForm,
  suggestPilgrimageSlug,
  toPilgrimagePayload,
  validatePilgrimageForm,
} from '@/utils/pilgrimages'
import type { PilgrimageFormData } from '@/utils/pilgrimages'

const { t } = useI18n()
const router = useRouter()
const context = useAdminContextStore()
const session = useAdminSessionStore()

onMounted(() => {
  void context.load()
})

const openParticipants = (id: string): void => {
  context.select(id)
  void router.push({ name: 'admin-participants', params: { id } })
}

/* ------------------------- dialog formularza ------------------------- */

const dialogOpen = ref(false)
const editing = ref<Pilgrimage | null>(null)
const form = ref<PilgrimageFormData>(pilgrimageFormDefaults())
const formErrors = ref<Record<string, string>>({})
const formBusy = ref(false)

const openNew = (): void => {
  editing.value = null
  form.value = pilgrimageFormDefaults()
  formErrors.value = {}
  dialogOpen.value = true
}

const openEdit = (row: Pilgrimage): void => {
  editing.value = row
  form.value = pilgrimageToForm(row)
  formErrors.value = {}
  dialogOpen.value = true
}

const onNameInput = (): void => {
  if (editing.value) return
  form.value.slug = suggestPilgrimageSlug(form.value.name)
}

const save = async (): Promise<void> => {
  const errors = validatePilgrimageForm(form.value)
  formErrors.value = errors
  if (Object.keys(errors).length > 0) return
  formBusy.value = true
  try {
    const payload = toPilgrimagePayload(form.value)
    const result = editing.value
      ? await session.repos.pilgrimages.update(editing.value.id, payload)
      : await session.repos.pilgrimages.create(payload)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    dialogOpen.value = false
    Notify.create({ type: 'positive', message: t('pilgrimages.saved') })
    await context.load()
  } finally {
    formBusy.value = false
  }
}

/* ------------------------- usuwanie ------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<Pilgrimage | null>(null)
const deleteBusy = ref(false)

const askDelete = (row: Pilgrimage): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  deleteBusy.value = true
  try {
    const result = await session.repos.pilgrimages.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('pilgrimages.deleted') })
    await context.load()
  } finally {
    deleteBusy.value = false
  }
}
</script>

<template>
  <q-page padding data-testid="admin-pilgrimages-list">
    <q-banner v-if="context.error" dense class="bg-negative text-white q-mb-md">
      {{ context.error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="context.load()" />
      </template>
    </q-banner>

    <ListSkeleton v-if="context.loading && !context.available.length" :rows="3" />

    <div v-else-if="!context.loading && context.available.length > 0">
      <q-card
        v-for="p in context.available"
        :key="p.id"
        flat
        bordered
        class="q-pa-md q-mb-sm"
        :data-testid="`admin-pilgrimage-row-${p.id}`"
      >
        <div class="row items-start no-wrap q-gutter-sm">
          <div class="col">
            <div class="text-body1 text-weight-medium">{{ p.name }}</div>
            <div class="text-caption text-grey-7">
              {{ formatDate(p.startDate) }} - {{ formatDate(p.endDate) }}
            </div>
            <q-badge class="q-mt-xs" :color="p.id === context.activeId ? 'positive' : 'grey-6'">
              {{
                p.id === context.activeId
                  ? t('pilgrimages.active')
                  : t(pilgrimageStatusKey(p.status))
              }}
            </q-badge>
          </div>
          <div class="column q-gutter-xs">
            <q-btn
              color="primary"
              no-caps
              size="sm"
              icon="mdi-check"
              :label="t('context.use')"
              @click="openParticipants(p.id)"
            />
            <q-btn
              flat
              no-caps
              size="sm"
              icon="mdi-pencil"
              :label="t('common.edit')"
              @click="openEdit(p)"
            />
            <q-btn
              flat
              no-caps
              size="sm"
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              @click="askDelete(p)"
            />
          </div>
        </div>
      </q-card>
    </div>

    <EmptyState
      v-if="!context.loading && context.available.length === 0 && !context.error"
      icon="mdi-flag-outline"
      :title="t('pilgrimages.empty')"
      :action-label="t('pilgrimages.new')"
      @action="openNew"
    />

    <div class="page-actions-bottom">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('pilgrimages.new')"
        data-testid="admin-pilgrimage-new"
        class="full-width"
        @click="openNew"
      />
    </div>

    <q-dialog v-model="dialogOpen" persistent>
      <q-card style="min-width: 360px; max-width: 640px; width: 100%">
        <q-card-section>
          <div class="text-h6">
            {{ editing ? t('pilgrimages.edit') : t('pilgrimages.new') }}
          </div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <q-input
            v-model="form.name"
            :label="t('pilgrimages.name')"
            :error="Boolean(formErrors.name)"
            :error-message="formErrors.name ? t(formErrors.name) : ''"
            outlined
            dense
            data-testid="admin-pilgrimage-name"
            @update:model-value="onNameInput"
          />
          <q-input
            v-model="form.slug"
            :label="t('common.slug')"
            :error="Boolean(formErrors.slug)"
            :error-message="formErrors.slug ? t(formErrors.slug) : ''"
            outlined
            dense
          />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model="form.edition"
                :label="t('pilgrimages.edition')"
                :error="Boolean(formErrors.edition)"
                :error-message="formErrors.edition ? t(formErrors.edition) : ''"
                outlined
                dense
                inputmode="numeric"
              />
            </div>
            <div class="col-6">
              <q-select
                v-model="form.status"
                :options="PILGRIMAGE_STATUSES.map((s) => ({ label: t(pilgrimageStatusKey(s)), value: s }))"
                emit-value
                map-options
                :label="t('pilgrimages.status')"
                outlined
                dense
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.startDate"
                :label="t('pilgrimages.startDate')"
                :error="Boolean(formErrors.startDate)"
                :error-message="formErrors.startDate ? t(formErrors.startDate) : ''"
                outlined
                dense
                type="date"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.endDate"
                :label="t('pilgrimages.endDate')"
                :error="Boolean(formErrors.endDate)"
                :error-message="formErrors.endDate ? t(formErrors.endDate) : ''"
                outlined
                dense
                type="date"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.capacity"
                :label="t('pilgrimages.capacity')"
                :error="Boolean(formErrors.capacity)"
                :error-message="formErrors.capacity ? t(formErrors.capacity) : ''"
                outlined
                dense
                inputmode="numeric"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.retentionMonths"
                :label="t('pilgrimages.retentionMonths')"
                :error="Boolean(formErrors.retentionMonths)"
                :error-message="formErrors.retentionMonths ? t(formErrors.retentionMonths) : ''"
                outlined
                dense
                inputmode="numeric"
              />
            </div>
          </div>
          <q-toggle v-model="form.enrollmentOpen" :label="t('pilgrimages.enrollmentOpen')" />
          <q-input
            v-model="form.description"
            :label="t('pilgrimages.description')"
            outlined
            dense
            type="textarea"
          />
          <q-input v-model="form.contactName" :label="t('pilgrimages.contactName')" outlined dense />
          <q-input
            v-model="form.contactPhone"
            :label="t('pilgrimages.contactPhone')"
            outlined
            dense
            type="tel"
          />
          <q-input
            v-model="form.contactEmail"
            :label="t('pilgrimages.contactEmail')"
            :error="Boolean(formErrors.contactEmail)"
            :error-message="formErrors.contactEmail ? t(formErrors.contactEmail) : ''"
            outlined
            dense
            type="email"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="dialogOpen = false" />
          <q-btn
            color="primary"
            no-caps
            :label="t('common.save')"
            :loading="formBusy"
            data-testid="admin-pilgrimage-save"
            @click="save"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('pilgrimages.deleteTitle') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('pilgrimages.deleteConfirm', { name: deleteTarget?.name }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="deleteBusy"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>
