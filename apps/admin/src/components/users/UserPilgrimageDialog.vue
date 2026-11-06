<script setup lang="ts">
/** Przypisanie konta do jednej pielgrzymki (admin tylko swojej, superadmin dowolnej). */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import type { AdminUser, Pilgrimage } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'

const props = defineProps<{
  modelValue: boolean
  user: AdminUser | null
  pilgrimages: Pilgrimage[]
  canClear: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const { t } = useI18n()
const session = useAdminSessionStore()

const selected = ref<string | null>(null)
const busy = ref(false)

const options = computed(() =>
  props.pilgrimages.map((pilgrimage) => ({ label: pilgrimage.name, value: pilgrimage.id })),
)

watch(
  () => [props.modelValue, props.user] as const,
  ([open]) => {
    if (open) selected.value = props.user?.assignedPilgrimage ?? null
  },
  { immediate: true },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const user = props.user
  if (!user) return
  busy.value = true
  try {
    const result = await session.repos.users.assignPilgrimage(user.id, selected.value, {
      expectedUpdatedAt: user.updatedAt,
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    Notify.create({ type: 'positive', message: t('users.assigned') })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="emit('update:modelValue', $event)">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('users.assignTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <p class="text-body2 text-grey-7 q-ma-none">{{ user?.email }}</p>
        <q-select
          v-model="selected"
          :options="options"
          emit-value
          map-options
          :clearable="canClear"
          :label="t('users.pilgrimage')"
          outlined
          stack-label
        />
        <p class="text-caption text-grey-7 q-ma-none">{{ t('users.assignHint') }}</p>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
