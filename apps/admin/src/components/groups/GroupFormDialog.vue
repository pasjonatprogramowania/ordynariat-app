<script setup lang="ts">
/**
 * Formularz grupy - tworzenie i edycja (E3-07).
 * Walidacja przez groupFormSchema; kolor wyłącznie z palety GROUP_COLORS.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { groupFormSchema } from '@ordynariat/shared'
import type { Group } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { isValidGroupColor } from '@/utils/groups'
import GroupColorPicker from './GroupColorPicker.vue'

const { t } = useI18n()

const props = defineProps<{ modelValue: boolean; pilgrimageId: string; group?: Group | null }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const form = ref({
  name: '',
  leaderName: '',
  leaderPhone: '',
  capacity: undefined as number | undefined,
  color: '',
  sortOrder: undefined as number | undefined,
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)

const resetFromGroup = (): void => {
  form.value = {
    name: props.group?.name ?? '',
    leaderName: props.group?.leaderName ?? '',
    leaderPhone: props.group?.leaderPhone ?? '',
    capacity: props.group?.capacity,
    color: props.group?.color ?? '',
    sortOrder: props.group?.sortOrder,
  }
  errors.value = {}
}

// Otwarcie dialogu zawsze startuje ze świeżych danych edytowanej grupy.
watch(
  () => props.modelValue,
  (open) => {
    if (open) resetFromGroup()
  },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = groupFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    name: form.value.name.trim(),
    leaderName: form.value.leaderName.trim() || undefined,
    leaderPhone: form.value.leaderPhone.trim() || undefined,
    color: form.value.color || undefined,
    capacity: form.value.capacity,
    sortOrder: form.value.sortOrder,
  })
  const next: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      next[String(issue.path[0] ?? 'form')] = t(`validation.${issue.message}`)
    }
  }
  // Kolor spoza palety odrzucamy niezależnie od schematu (schemat dopuszcza tekst).
  if (form.value.color && !isValidGroupColor(form.value.color)) {
    next.color = t('validation.color')
  }
  errors.value = next
  if (!parsed.success || next.color) return
  busy.value = true
  try {
    const payload = {
      pilgrimage: props.pilgrimageId,
      name: parsed.data.name,
      leaderName: parsed.data.leaderName,
      leaderPhone: parsed.data.leaderPhone,
      color: parsed.data.color,
      capacity: parsed.data.capacity,
      sortOrder: parsed.data.sortOrder,
    }
    const result = props.group
      ? await adminRepos.groups.update(props.group.id, payload, {
          expectedUpdatedAt: props.group.updatedAt,
        })
      : await adminRepos.groups.create(payload)
    if (!result.ok) {
      errors.value = { form: result.error.message }
      return
    }
    Notify.create({ type: 'positive', message: t('groups.saved') })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="props.modelValue" persistent @update:model-value="close">
    <q-card class="admin-dialog-card" data-testid="admin-group-form">
      <q-card-section>
        <div class="text-h6">{{ props.group ? t('groups.edit') : t('groups.create') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>
        <q-input
          v-model="form.name"
          :label="t('groups.name')"
          :error="Boolean(errors.name)"
          :error-message="errors.name"
          outlined
          dense
        />
        <q-input v-model="form.leaderName" :label="t('groups.leaderName')" outlined dense />
        <q-input v-model="form.leaderPhone" :label="t('groups.leaderPhone')" outlined dense />
        <q-input
          v-model.number="form.capacity"
          :label="t('groups.capacity')"
          type="number"
          min="1"
          outlined
          dense
        />
        <q-input
          v-model.number="form.sortOrder"
          type="number"
          :label="t('common.sortOrder')"
          outlined
          dense
          clearable
          :error="Boolean(errors.sortOrder)"
          :error-message="errors.sortOrder"
        />
        <div>
          <div class="text-caption q-mb-xs">{{ t('groups.color') }}</div>
          <GroupColorPicker v-model="form.color" />
          <div v-if="errors.color" class="text-negative text-caption q-mt-xs">{{ errors.color }}</div>
        </div>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
