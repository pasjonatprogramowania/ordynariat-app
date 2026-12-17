<script setup lang="ts">
/**
 * Formularz grupy - tworzenie i edycja (E3-07).
 * Walidacja przez groupFormSchema; kolor wyłącznie z palety GROUP_COLORS.
 *
 * ADR-0044: opiekun grupy to konto użytkownika z rolą `opiekun` w tej samej
 * pielgrzymce; zapis ustawia `users.guardian_group` (poprzedni opiekun jest
 * odpinany). `groups.leader_participant` zostaje w bazie jako relacja legacy
 * (kontakt) — UI go nie zapisuje, a stary tekst służy jako fallback.
 * Kolumna `sort_order` zostaje w bazie, ale nie ma inputu - wartość
 * przechodzi w payloadzie bez zmian.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { formatPhonePl, groupFormSchema } from '@ordynariat/shared'
import type { AdminUser, Group } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { isValidGroupColor } from '@/utils/groups'
import GroupColorPicker from './GroupColorPicker.vue'

const { t } = useI18n()

const props = defineProps<{
  pilgrimageId: string
  group?: Group | null
  defaultSortOrder?: number
  /** Kolejny wolny kolor palety dla nowej grupy (G1, #582). */
  defaultColor?: string
}>()

const model = defineModel<boolean>({ required: true })

const emit = defineEmits<{ (e: 'saved'): void }>()

const form = ref({
  name: '',
  capacity: undefined as number | undefined,
  color: '',
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)
const guardians = ref<AdminUser[]>([])
const guardiansLoading = ref(false)
const guardianId = ref<string | null>(null)
/** Opiekun zapisany w bazie dla tej grupy (do odpięcia przy zmianie). */
const storedGuardianId = ref<string | null>(null)
/** Stary tekst opiekuna (fallback, gdy brak konta opiekuna) - tylko wyświetlanie. */
const legacyLeader = ref({ name: '', phone: '' })
/** `sort_order` bez inputu - przechodzi w payloadzie bez zmian. */
const sortOrder = ref<number | undefined>(undefined)

const guardianOptions = computed(() =>
  guardians.value.map((user) => ({ label: user.name || user.email, value: user.id })),
)
const selectedGuardian = computed(() => guardians.value.find((user) => user.id === guardianId.value) ?? null)

/** Escapowanie backslashu i cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const loadGuardians = async (): Promise<void> => {
  if (!props.pilgrimageId) {
    guardians.value = []
    return
  }
  guardiansLoading.value = true
  try {
    // Lista serwerowa jest już ograniczona do pielgrzymki administratora;
    // filtr zawęża do funkcji opiekuna (ADR-0044) i pielgrzymki grupy
    // (przypisani do niej albo bez przypisania).
    const result = await adminRepos.users.listPage({
      page: 1,
      perPage: 200,
      filter: `role = "opiekun" && (assigned_pilgrimage = "${esc(props.pilgrimageId)}" || assigned_pilgrimage = "")`,
    })
    guardians.value = result.ok ? result.data.items : []
  } finally {
    guardiansLoading.value = false
  }
  storedGuardianId.value = props.group
    ? (guardians.value.find((user) => user.guardianGroup === props.group?.id)?.id ?? null)
    : null
  guardianId.value = storedGuardianId.value
}

const resetFromGroup = async (): Promise<void> => {
  form.value = {
    name: props.group?.name ?? '',
    capacity: props.group?.capacity,
    color: props.group?.color ?? props.defaultColor ?? '',
  }
  legacyLeader.value = {
    name: props.group?.leaderName ?? '',
    phone: props.group?.leaderPhone ?? '',
  }
  sortOrder.value = props.group?.sortOrder ?? props.defaultSortOrder
  errors.value = {}
  guardianId.value = null
  storedGuardianId.value = null
  await loadGuardians()
}

// Otwarcie dialogu zawsze startuje ze świeżych danych edytowanej grupy.
watch(
  () => model.value,
  (open) => {
    if (open) void resetFromGroup()
  },
)

const close = (): void => {
  model.value = false
}

const save = async (): Promise<void> => {
  const parsed = groupFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    name: form.value.name.trim(),
    color: form.value.color || undefined,
    capacity: form.value.capacity,
    sortOrder: sortOrder.value,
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
    // `leader_participant` nie jest wysyłany — zostaje jako legacy w bazie.
    const payload: Partial<Group> = {
      pilgrimage: props.pilgrimageId,
      name: parsed.data.name,
      color: parsed.data.color,
      capacity: parsed.data.capacity,
      sortOrder: sortOrder.value,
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
    // Zmiana opiekuna: odepnij poprzednie konto, przypisz wybrane (ADR-0044).
    if (guardianId.value !== storedGuardianId.value) {
      if (storedGuardianId.value) {
        const detached = await adminRepos.users.setGuardianGroup(storedGuardianId.value, null)
        if (!detached.ok) {
          errors.value = { form: detached.error.message }
          return
        }
      }
      if (guardianId.value) {
        const attached = await adminRepos.users.setGuardianGroup(guardianId.value, result.data.id)
        if (!attached.ok) {
          errors.value = { form: attached.error.message }
          return
        }
      }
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
  <q-dialog :model-value="model" persistent @update:model-value="close">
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
        <q-select
          v-model="guardianId"
          :options="guardianOptions"
          :loading="guardiansLoading"
          :label="t('groups.leaderName')"
          emit-value
          map-options
          clearable
          outlined
          dense
          data-testid="admin-group-guardian"
        />
        <div v-if="selectedGuardian" class="text-body2 q-mb-sm" data-testid="admin-group-leader-contact">
          {{ formatPhonePl(selectedGuardian.phone) }} · {{ selectedGuardian.email }}
        </div>
        <div
          v-else-if="legacyLeader.name || legacyLeader.phone"
          class="text-body2 text-grey-7 q-mb-sm"
          data-testid="admin-group-leader-legacy"
        >
          {{ [legacyLeader.name, formatPhonePl(legacyLeader.phone)].filter(Boolean).join(' — ') }}
        </div>
        <q-input
          v-model.number="form.capacity"
          :label="t('groups.capacity')"
          type="number"
          min="1"
          outlined
          dense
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
