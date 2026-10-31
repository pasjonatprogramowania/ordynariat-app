<script setup lang="ts">
/**
 * Szczegóły pielgrzymki (`/pielgrzymki/:id`) - edycja wprost na stronie.
 * Lista (`PilgrimagesView`) ma szybszy dialog; ten widok obsługuje deep linki.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Notify } from 'quasar'
import type { Pilgrimage } from '@ordynariat/shared'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useAdminSessionStore } from '@/stores/adminSession'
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
const route = useRoute()
const router = useRouter()
const session = useAdminSessionStore()

const id = computed(() => String(route.params.id ?? ''))
const loading = ref(false)
const error = ref('')
const loaded = ref<Pilgrimage | null>(null)
const form = ref<PilgrimageFormData>(pilgrimageFormDefaults())
const formErrors = ref<Record<string, string>>({})
const busy = ref(false)

const fetchOne = async (): Promise<void> => {
  if (!id.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await session.repos.pilgrimages.getById(id.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    loaded.value = result.data
    form.value = pilgrimageToForm(result.data)
  } finally {
    loading.value = false
  }
}

onMounted(fetchOne)
watch(id, fetchOne)

const onNameInput = (): void => {
  form.value.slug = suggestPilgrimageSlug(form.value.name)
}

const save = async (): Promise<void> => {
  if (!loaded.value) return
  const errors = validatePilgrimageForm(form.value)
  formErrors.value = errors
  if (Object.keys(errors).length > 0) return
  busy.value = true
  try {
    const result = await session.repos.pilgrimages.update(loaded.value.id, toPilgrimagePayload(form.value))
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    loaded.value = result.data
    Notify.create({ type: 'positive', message: t('pilgrimages.saved') })
  } finally {
    busy.value = false
  }
}

const back = (): void => {
  void router.push({ name: 'admin-pilgrimages' })
}
</script>

<template>
  <q-page padding>
    <q-btn flat dense no-caps color="primary" icon="mdi-arrow-left" :label="t('common.back')" @click="back" />
    <h1 class="text-h5 q-mb-md">{{ t('pilgrimages.detail') }}</h1>

    <ListSkeleton v-if="loading" :rows="5" />

    <q-banner v-else-if="error" dense class="bg-negative text-white">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchOne" />
      </template>
    </q-banner>

    <q-card v-else-if="loaded" flat bordered class="q-pa-md q-gutter-sm" style="max-width: 720px">
      <q-input
        v-model="form.name"
        :label="t('pilgrimages.name')"
        :error="Boolean(formErrors.name)"
        :error-message="formErrors.name ? t(formErrors.name) : ''"
        outlined
        dense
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
          <q-input v-model="form.startDate" :label="t('pilgrimages.startDate')" outlined dense type="date" />
        </div>
        <div class="col-6">
          <q-input v-model="form.endDate" :label="t('pilgrimages.endDate')" outlined dense type="date" />
        </div>
        <div class="col-6">
          <q-input
            v-model="form.capacity"
            :label="t('pilgrimages.capacity')"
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
      <q-input v-model="form.contactPhone" :label="t('pilgrimages.contactPhone')" outlined dense type="tel" />
      <q-input
        v-model="form.contactEmail"
        :label="t('pilgrimages.contactEmail')"
        outlined
        dense
        type="email"
      />
      <div class="row justify-end q-gutter-sm">
        <q-btn flat no-caps :label="t('common.back')" @click="back" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </div>
    </q-card>
  </q-page>
</template>
