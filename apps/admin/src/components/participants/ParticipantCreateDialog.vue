<script setup lang="ts">
/**
 * Ręczne dodawanie uczestnika (panel organizatora).
 * Pola jak import CSV (imię, nazwisko, e-mail, telefon + grupa);
 * status `pending` nadaje hook serwera, a zgodę na przetwarzanie
 * formularz (tak samo jak import). Grupa jest dopisywana osobnym
 * `updateAdmin`, bo `participants.create` jej nie przyjmuje.
 *
 * ADR-0044: każdy dodany uczestnik dostaje konto z funkcją
 * (`uczestnik` domyślnie, `opiekun` wymaga grupy). Konto jest
 * tworzone albo — gdy już istnieje — linkowane przez `participants.user`.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { emailSchema, phoneSchema } from '@ordynariat/shared'
import type { AdminUser, Group, Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { normalizeEmail } from '@/utils/users'

const props = defineProps<{
  pilgrimageId: string
  groups: Group[]
}>()
const model = defineModel<boolean>({ required: true })
const emit = defineEmits<{
  (e: 'created', participant: Participant): void
}>()

const { t } = useI18n()

const firstName = ref('')
const lastName = ref('')
const email = ref('')
const phone = ref('')
const groupId = ref<string | null>(null)
const functionRole = ref<'user' | 'opiekun'>('user')
const errors = ref<Record<string, string>>({})
const busy = ref(false)

const functionOptions = computed(() => [
  { label: t('participants.functions.user'), value: 'user' as const },
  { label: t('participants.functions.opiekun'), value: 'opiekun' as const },
])

const groupOptions = computed(() => [
  { label: t('participants.noGroup'), value: null },
  ...props.groups.map((group) => ({ label: group.name, value: group.id })),
])

watch(
  () => model.value,
  (open) => {
    if (open) {
      firstName.value = ''
      lastName.value = ''
      email.value = ''
      phone.value = ''
      groupId.value = null
      functionRole.value = 'user'
      errors.value = {}
      busy.value = false
    }
  },
)

const close = (): void => {
  model.value = false
}

/** Mapuje błąd serwera (pole z `error.details[0].path`) na pole formularza. */
const mapServerError = (error: {
  details?: ReadonlyArray<{ path: string }>
  serverMessage?: string
  message: string
}): Record<string, string> => {
  const field = error.details?.[0]?.path
  const target =
    field === 'email'
      ? 'email'
      : field === 'phone'
        ? 'phone'
        : field === 'first_name'
          ? 'firstName'
          : field === 'last_name'
            ? 'lastName'
            : field === 'role'
              ? 'functionRole'
              : field === 'guardian_group'
                ? 'groupId'
                : 'form'
  return { [target]: error.serverMessage || error.message }
}

const save = async (): Promise<void> => {
  const first = firstName.value.trim()
  const last = lastName.value.trim()
  const mail = normalizeEmail(email.value)
  const tel = phone.value.trim()
  const next: Record<string, string> = {}
  if (!first) next.firstName = t('validation.firstName')
  if (!last) next.lastName = t('validation.lastName')
  if (!emailSchema.safeParse(mail).success) next.email = t('validation.email')
  if (!phoneSchema.safeParse(tel).success) next.phone = t('validation.phone')
  if (functionRole.value === 'opiekun' && !groupId.value)
    next.groupId = t('participants.groupRequiredForGuardian')
  errors.value = next
  if (Object.keys(next).length > 0) return
  busy.value = true
  try {
    // 1. Konto z funkcją (ADR-0044): istniejące linkujemy, nowe zakładamy.
    let account: AdminUser | null = null
    const found = await adminRepos.users.listPage({
      page: 1,
      perPage: 10,
      // `:lower`: zastane konta mogą mieć w bazie wielkie litery (#965).
      filter: `email:lower = "${mail.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
    })
    const matches = found.ok ? found.data.items : []
    // Logowanie działa na adres małymi literami, więc to konto ma pierwszeństwo.
    const existing = matches.find((user) => user.email === mail) ?? matches[0]
    if (existing) {
      if (existing.role !== functionRole.value) {
        errors.value = { functionRole: t('participants.functionMismatch') }
        return
      }
      account = existing
      if (functionRole.value === 'opiekun' && groupId.value && existing.guardianGroup !== groupId.value) {
        const attached = await adminRepos.users.setGuardianGroup(existing.id, groupId.value)
        if (!attached.ok) {
          errors.value = mapServerError(attached.error)
          return
        }
      }
    } else {
      const createdAccount = await adminRepos.users.create({
        email: mail,
        name: `${first} ${last}`.trim(),
        role: functionRole.value,
        assignedPilgrimage: props.pilgrimageId,
        ...(functionRole.value === 'opiekun' && groupId.value ? { guardianGroup: groupId.value } : {}),
      })
      if (!createdAccount.ok) {
        errors.value = mapServerError(createdAccount.error)
        return
      }
      account = createdAccount.data
    }

    // 2. Rekord uczestnika i powiązanie z kontem (`participants.user`).
    const result = await adminRepos.participants.create({
      pilgrimageId: props.pilgrimageId,
      firstName: first,
      lastName: last,
      email: mail,
      phone: tel,
      consentProcessing: true,
      consentHealth: false,
      consentImage: false,
    })
    if (!result.ok) {
      errors.value = mapServerError(result.error)
      return
    }
    let created = result.data
    if (account) {
      const linked = await adminRepos.participants.updateAdmin(
        created.id,
        { userId: account.id },
        created.updatedAt,
      )
      if (linked.ok) {
        created = linked.data
      } else {
        errors.value = mapServerError(linked.error)
        return
      }
    }
    if (groupId.value) {
      const grouped = await adminRepos.participants.updateAdmin(
        created.id,
        { groupId: groupId.value },
        created.updatedAt,
      )
      if (grouped.ok) {
        created = grouped.data
      } else {
        errors.value = mapServerError(grouped.error)
        return
      }
    }
    Notify.create({ type: 'positive', message: t('participants.createdOk') })
    close()
    emit('created', created)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="model" persistent>
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('participants.createTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <p class="text-body2 text-grey-7 q-ma-none">
          {{ t('participants.createHint') }}
        </p>
        <q-banner
          v-if="errors && Object.keys(errors).length > 0"
          dense
          class="bg-negative text-white"
          data-testid="admin-participant-create-error"
        >
          {{ errors.form ?? t('participants.invalidField') }}
        </q-banner>
        <q-input
          v-model="firstName"
          :label="t('participants.firstName')"
          outlined
          dense
          autocomplete="given-name"
          :error="Boolean(errors.firstName)"
          :error-message="errors.firstName"
          data-testid="admin-participant-create-first-name"
        />
        <q-input
          v-model="lastName"
          :label="t('participants.lastName')"
          outlined
          dense
          autocomplete="family-name"
          :error="Boolean(errors.lastName)"
          :error-message="errors.lastName"
          data-testid="admin-participant-create-last-name"
        />
        <q-input
          v-model="email"
          :label="t('participants.email')"
          outlined
          dense
          type="email"
          autocomplete="email"
          :error="Boolean(errors.email)"
          :error-message="errors.email"
          data-testid="admin-participant-create-email"
        />
        <q-input
          v-model="phone"
          :label="t('participants.phone')"
          outlined
          dense
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          :error="Boolean(errors.phone)"
          :error-message="errors.phone"
          data-testid="admin-participant-create-phone"
        />
        <q-select
          v-model="functionRole"
          :options="functionOptions"
          emit-value
          map-options
          :label="t('participants.function')"
          outlined
          dense
          :error="Boolean(errors.functionRole)"
          :error-message="errors.functionRole"
          data-testid="admin-participant-create-function"
        />
        <q-select
          v-model="groupId"
          :options="groupOptions"
          emit-value
          map-options
          :label="t('participants.group')"
          outlined
          dense
          :error="Boolean(errors.groupId)"
          :error-message="errors.groupId"
          data-testid="admin-participant-create-group"
        />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.add')"
          :loading="busy"
          data-testid="admin-participant-create-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
