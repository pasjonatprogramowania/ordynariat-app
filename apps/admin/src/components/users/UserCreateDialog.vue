<script setup lang="ts">
/**
 * Dialog dodawania użytkownika (zakładka Użytkownicy).
 * Tworzy konto jednym żądaniem (e-mail + opcjonalna nazwa, funkcja, grupa
 * opiekuna); konto aktywuje się pierwszym logowaniem kodem OTP.
 *
 * ADR-0044: funkcja to `users.role` — opiekun i admin (admin tylko dla
 * superadministratora). Opiekun wymaga grupy w kontekście pielgrzymki.
 * ADR-0046: panel Użytkownicy zakłada wyłącznie konta personelu; uczestnicy
 * powstają w panelu Uczestnicy.
 * Konto administratora bez przypisanej pielgrzymki nie może zakładać kont
 * (reguła serwera) — dialog mówi o tym wprost zamiast pokazywać 400.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { emailSchema } from '@ordynariat/shared'
import type { Group, Pilgrimage } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { normalizeEmail } from '@/utils/users'

const { t } = useI18n()

const props = defineProps<{
  modelValue: boolean
  pilgrimages: Pilgrimage[]
  canGrantAdmin: boolean
  /** Kontekst pielgrzymki - do listy grup przy wyborze opiekuna. */
  pilgrimageId?: string
  /** Pielgrzymka przypisana do konta zalogowanego administratora. */
  assignedPilgrimage?: string
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

type CreateRole = 'opiekun' | 'admin'

const email = ref('')
const name = ref('')
const role = ref<CreateRole>('opiekun')
const pilgrimage = ref<string | null>(null)
const guardianGroup = ref<string | null>(null)
const groups = ref<Group[]>([])
const groupsLoading = ref(false)
const errors = ref<Record<string, string>>({})
const busy = ref(false)

/** Administrator bez pielgrzymki nie przejdzie reguły create serwera. */
const blockedByAssignment = computed(() => !props.canGrantAdmin && !props.assignedPilgrimage)

const roleOptions = computed<{ label: string; value: CreateRole }[]>(() => {
  const options: { label: string; value: CreateRole }[] = [
    { label: t('users.roles.opiekun'), value: 'opiekun' },
  ]
  if (props.canGrantAdmin) {
    options.push({ label: t('users.roles.admin'), value: 'admin' })
  }
  return options
})

const pilgrimageOptions = computed(() =>
  props.pilgrimages.map((item) => ({ label: item.name, value: item.id })),
)

const groupOptions = computed(() => groups.value.map((item) => ({ label: item.name, value: item.id })))

const showGroup = computed(() => role.value === 'opiekun')

const loadGroups = async (): Promise<void> => {
  if (!props.pilgrimageId) {
    groups.value = []
    return
  }
  groupsLoading.value = true
  try {
    const result = await adminRepos.groups.list(props.pilgrimageId, { perPage: 100 })
    groups.value = result.ok ? result.data : []
  } finally {
    groupsLoading.value = false
  }
}

const reset = (): void => {
  email.value = ''
  name.value = ''
  role.value = 'opiekun'
  pilgrimage.value = props.pilgrimageId ?? null
  guardianGroup.value = null
  errors.value = {}
  busy.value = false
  groups.value = []
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      reset()
      // Domyślnie zakładamy opiekuna — grupy trzeba pobrać od razu.
      if (role.value === 'opiekun') void loadGroups()
    }
  },
  { immediate: true },
)

watch(role, (next) => {
  if (next === 'opiekun') {
    guardianGroup.value = null
    void loadGroups()
  } else {
    guardianGroup.value = null
    groups.value = []
  }
})

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  if (blockedByAssignment.value) {
    errors.value = { form: t('users.assignmentRequired') }
    return
  }
  const parsed = emailSchema.safeParse(normalizeEmail(email.value))
  if (!parsed.success) {
    errors.value = { email: t(parsed.error.issues[0]?.message ?? 'validation.email') }
    return
  }
  if (role.value === 'opiekun' && !guardianGroup.value) {
    errors.value = { guardianGroup: t('users.guardianGroupRequired') }
    return
  }
  errors.value = {}
  busy.value = true
  try {
    // Opiekun zawsze w kontekście bieżącej pielgrzymki (serwer wymaga
    // zgodności grupy z pielgrzymką administratora - ADR-0042a).
    // Uczestnik: pielgrzymka wybrana w formularzu, a dla administratora
    // bez superuprawnień serwer i tak przypisze jego własną (ADR-0044).
    const assignedPilgrimage =
      role.value === 'opiekun' ? props.pilgrimageId : pilgrimage.value || props.pilgrimageId || undefined
    const created = await adminRepos.users.create({
      email: parsed.data,
      ...(name.value.trim() ? { name: name.value.trim() } : {}),
      role: role.value,
      ...(assignedPilgrimage ? { assignedPilgrimage } : {}),
      ...(role.value === 'opiekun' && guardianGroup.value ? { guardianGroup: guardianGroup.value } : {}),
    })
    if (!created.ok) {
      const field = created.error.details?.[0]?.path
      const target =
        field === 'email'
          ? 'email'
          : field === 'role'
            ? 'role'
            : field === 'guardian_group'
              ? 'guardianGroup'
              : field === 'assigned_pilgrimage'
                ? 'pilgrimage'
                : 'form'
      errors.value = { [target]: created.error.serverMessage || created.error.message }
      return
    }
    Notify.create({ type: 'positive', message: t('users.created') })
    close()
    emit('saved')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="emit('update:modelValue', $event)">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('users.createTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <p class="text-body2 text-grey-7 q-ma-none">
          {{ t('users.createHint') }}
        </p>
        <q-banner
          v-if="blockedByAssignment"
          dense
          class="bg-warning text-black"
          data-testid="admin-user-create-no-pilgrimage"
        >
          {{ t('users.assignmentRequired') }}
        </q-banner>
        <q-banner v-if="errors && Object.keys(errors).length > 0" dense class="bg-negative text-white">
          {{ errors.form ?? t('users.invalidField') }}
        </q-banner>
        <q-input
          v-model="email"
          :label="t('users.email')"
          outlined
          dense
          type="email"
          autocomplete="email"
          :error="Boolean(errors.email)"
          :error-message="errors.email"
          data-testid="admin-user-create-email"
        />
        <q-input
          v-model="name"
          :label="t('users.createNameLabel')"
          outlined
          dense
          autocomplete="name"
          data-testid="admin-user-create-name"
        />
        <q-select
          v-model="role"
          :options="roleOptions"
          emit-value
          map-options
          :label="t('users.role')"
          outlined
          dense
          :error="Boolean(errors.role)"
          :error-message="errors.role"
          data-testid="admin-user-create-role"
        />
        <q-select
          v-if="role !== 'opiekun'"
          v-model="pilgrimage"
          :options="pilgrimageOptions"
          emit-value
          map-options
          clearable
          :label="t('users.pilgrimage')"
          outlined
          dense
          data-testid="admin-user-create-pilgrimage"
        />
        <q-select
          v-if="showGroup"
          v-model="guardianGroup"
          :options="groupOptions"
          emit-value
          map-options
          clearable
          :loading="groupsLoading"
          :label="t('users.guardianGroup')"
          outlined
          dense
          :error="Boolean(errors.guardianGroup)"
          :error-message="errors.guardianGroup"
          data-testid="admin-user-create-group"
        />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.add')"
          :loading="busy"
          :disable="blockedByAssignment"
          data-testid="admin-user-create-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
