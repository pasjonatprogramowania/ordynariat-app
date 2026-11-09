<script setup lang="ts">
/**
 * Dialog dodawania użytkownika (zakładka Użytkownicy).
 * Tworzy konto jednym żądaniem (e-mail + opcjonalna nazwa, rola, pielgrzymka,
 * grupa opiekuna); konto aktywuje się pierwszym logowaniem kodem OTP.
 * Role do wyboru to wyłącznie `admin` (tylko superadministrator,
 * prop `canGrantAdmin`) i `opiekun` (ADR-0042) - panel nie zakłada zwykłych
 * kont (te powstają przez samodzielną rejestrację).
 * Dla opiekuna wymagana jest grupa (kontekst `pilgrimageId`, lista przez
 * `groups.list`); serwer weryfikuje zgodność grupy z pielgrzymką
 * administratora i losuje nieudostępniane hasło (logowanie kodem OTP).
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
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const email = ref('')
const name = ref('')
const role = ref<'admin' | 'opiekun'>(props.canGrantAdmin ? 'admin' : 'opiekun')
const pilgrimage = ref<string | null>(null)
const guardianGroup = ref<string | null>(null)
const groups = ref<Group[]>([])
const groupsLoading = ref(false)
const error = ref('')
const busy = ref(false)

const roleOptions = computed<{ label: string; value: 'admin' | 'opiekun' }[]>(() => {
  const options: { label: string; value: 'admin' | 'opiekun' }[] = [
    // Klucz users.roles.opiekun (spójny z tabelą: users.roles.${role}).
    { label: t('users.roles.opiekun'), value: 'opiekun' },
  ]
  if (props.canGrantAdmin) {
    options.unshift({ label: t('users.roles.admin'), value: 'admin' })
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

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      email.value = ''
      name.value = ''
      role.value = props.canGrantAdmin ? 'admin' : 'opiekun'
      pilgrimage.value = null
      guardianGroup.value = null
      error.value = ''
      busy.value = false
      if (!props.canGrantAdmin) void loadGroups()
      else groups.value = []
    }
  },
)

watch(role, (next) => {
  if (next === 'opiekun') void loadGroups()
  else guardianGroup.value = null
})

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = emailSchema.safeParse(normalizeEmail(email.value))
  if (!parsed.success) {
    error.value = t(parsed.error.issues[0]?.message ?? 'validation.email')
    return
  }
  if (role.value === 'opiekun' && !guardianGroup.value) {
    // NOWY klucz locale: users.guardianGroupRequired (koordynator doda).
    error.value = t('users.guardianGroupRequired')
    return
  }
  error.value = ''
  busy.value = true
  try {
    // Opiekun zawsze w kontekście bieżącej pielgrzymki (serwer i tak wymaga
    // zgodności grupy z pielgrzymką administratora - ADR-0042a).
    const assignedPilgrimage = role.value === 'opiekun' ? props.pilgrimageId : pilgrimage.value || undefined
    const created = await adminRepos.users.create({
      email: parsed.data,
      ...(name.value.trim() ? { name: name.value.trim() } : {}),
      role: role.value,
      ...(assignedPilgrimage ? { assignedPilgrimage } : {}),
      ...(role.value === 'opiekun' && guardianGroup.value ? { guardianGroup: guardianGroup.value } : {}),
    })
    if (!created.ok) {
      Notify.create({ type: 'negative', message: created.error.message || t('common.error') })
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
        <q-banner v-if="error" dense class="bg-negative text-white">
          {{ error }}
        </q-banner>
        <q-input
          v-model="email"
          :label="t('users.email')"
          outlined
          dense
          type="email"
          autocomplete="email"
          :error="Boolean(error)"
          :error-message="error"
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
          data-testid="admin-user-create-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
