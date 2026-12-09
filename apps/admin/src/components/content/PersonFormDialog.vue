<script setup lang="ts">
/**
 * Dialog osoby / kontaktu wielokrotnego użytku (książka kontaktów).
 * Dane osobowe - repozytorium `people` nie korzysta z cache.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { personFormSchema } from '@ordynariat/shared'
import type { Person } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos } from '@/stores/adminSession'
import { resolveTargets } from '@/utils/targets'

const { t } = useI18n()
const context = useAdminContextStore()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  person?: Person | null
  /** Widok z jedną aktywną pielgrzymką (Kontakty): nowa osoba trafia tylko do niej, bez wyboru innych. */
  lockTarget?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const isEdit = computed(() => Boolean(props.person))

const targetOptions = computed(() => context.available.map((p) => ({ label: p.name, value: p.id })))
const targets = ref<string[]>([])

const name = ref('')
const role = ref('')
const phone = ref('')
const email = ref('')
const notes = ref('')
const sortOrder = ref<number | null>(null)
const errors = ref<Record<string, string>>({})
const busy = ref(false)

watch(
  () => [props.modelValue, props.person] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const person = props.person
    name.value = person?.name ?? ''
    role.value = person?.role ?? ''
    phone.value = person?.phone ?? ''
    email.value = person?.email ?? ''
    notes.value = person?.notes ?? ''
    sortOrder.value = person?.sortOrder ?? null
    if (!person) targets.value = [props.pilgrimageId]
    else targets.value = []
    errors.value = {}
  },
  { immediate: true },
)

const messageOf = (key: string): string => (key.startsWith('validation.') ? t(key) : key)

const save = async (): Promise<void> => {
  // Edycja zostaje w pielgrzymce rekordu, nawet po zmianie kontekstu. Nowa osoba w lockTarget
  // trafia do pielgrzymki aktywnej w chwili zapisu, a nie do tej z chwili otwarcia.
  const resolved = resolveTargets(props.lockTarget ? [props.pilgrimageId] : targets.value, props.pilgrimageId)
  const parsed = personFormSchema.safeParse({
    pilgrimage: props.person?.pilgrimage ?? resolved[0] ?? props.pilgrimageId,
    name: name.value,
    role: role.value.trim() || undefined,
    phone: phone.value.trim() || undefined,
    email: email.value.trim() || undefined,
    notes: notes.value.trim() || undefined,
    sortOrder: sortOrder.value ?? undefined,
  })
  if (!parsed.success) {
    const next: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      next[String(issue.path[0] ?? 'form')] = messageOf(String(issue.message))
    }
    errors.value = next
    return
  }
  busy.value = true
  try {
    if (isEdit.value && props.person) {
      const result = await adminRepos.people.update(props.person.id, parsed.data, {
        expectedUpdatedAt: props.person.updatedAt,
      })
      if (!result.ok) {
        errors.value = { form: result.error.message || t('common.error') }
        return
      }
    } else {
      let saved = 0
      let lastError = ''
      for (const target of resolved) {
        const result = await adminRepos.people.create({ ...parsed.data, pilgrimage: target })
        if (result.ok) saved += 1
        else lastError = result.error.message || t('common.error')
      }
      if (saved === 0) {
        errors.value = { form: lastError || t('common.error') }
        return
      }
      if (saved < resolved.length) {
        errors.value = { form: lastError || t('common.error') }
      }
    }
    Notify.create({ type: 'positive', message: t('people.saved') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-person-form">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ isEdit ? t('people.edit') : t('people.create') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>

        <q-select
          v-if="!isEdit && !lockTarget"
          v-model="targets"
          :options="targetOptions"
          emit-value
          map-options
          multiple
          use-chips
          :label="t('common.targets')"
          :hint="t('common.targetsHint')"
          outlined
          stack-label
          data-testid="admin-person-targets"
        />
        <q-input
          v-model="name"
          :label="t('people.name')"
          outlined
          stack-label
          :error="Boolean(errors.name)"
          :error-message="errors.name"
        />
        <q-input
          v-model="role"
          :label="t('people.role')"
          outlined
          stack-label
          :error="Boolean(errors.role)"
          :error-message="errors.role"
        />
        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-input
              v-model="phone"
              type="tel"
              inputmode="tel"
              autocomplete="tel"
              :label="t('people.phone')"
              outlined
              stack-label
              :error="Boolean(errors.phone)"
              :error-message="errors.phone"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-input
              v-model="email"
              type="email"
              inputmode="email"
              autocomplete="email"
              :label="t('people.email')"
              outlined
              stack-label
              :error="Boolean(errors.email)"
              :error-message="errors.email"
            />
          </div>
        </div>
        <q-input
          v-model="notes"
          :label="t('people.notes')"
          type="textarea"
          autogrow
          outlined
          stack-label
          :error="Boolean(errors.notes)"
          :error-message="errors.notes"
        />
        <q-input
          v-model.number="sortOrder"
          type="number"
          :label="t('common.sortOrder')"
          outlined
          stack-label
          clearable
          :error="Boolean(errors.sortOrder)"
          :error-message="errors.sortOrder"
        />
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
