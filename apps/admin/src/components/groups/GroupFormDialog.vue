<script setup lang="ts">
/**
 * Formularz grupy - tworzenie i edycja (E3-07).
 * Walidacja przez groupFormSchema; kolor wyłącznie z palety GROUP_COLORS.
 * Opiekun to link do uczestnika (ADR-0041): `ParticipantSelect` + kontakt
 * read-only; stare kolumny tekstowe służą jako fallback, UI ich nie zapisuje.
 * Kolumna `sort_order` zostaje w bazie, ale nie ma inputu - wartość
 * przechodzi w payloadzie bez zmian.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { groupFormSchema } from '@ordynariat/shared'
import type { Group, Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { isValidGroupColor } from '@/utils/groups'
import GroupColorPicker from './GroupColorPicker.vue'
import ParticipantSelect from './ParticipantSelect.vue'

const { t } = useI18n()

const props = defineProps<{ modelValue: boolean; pilgrimageId: string; group?: Group | null }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const form = ref({
  name: '',
  leaderParticipantId: null as string | null,
  capacity: undefined as number | undefined,
  color: '',
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)
/** Rekord wybranego opiekuna - kontakt read-only bez drugiego żądania. */
const leader = ref<Participant | null>(null)
/** Stary tekst opiekuna (fallback, gdy brak linku) - tylko do wyświetlenia. */
const legacyLeader = ref({ name: '', phone: '' })
/** `sort_order` bez inputu - przechodzi w payloadzie bez zmian. */
const sortOrder = ref<number | undefined>(undefined)

const resetFromGroup = async (): Promise<void> => {
  form.value = {
    name: props.group?.name ?? '',
    leaderParticipantId: props.group?.leaderParticipantId ?? null,
    capacity: props.group?.capacity,
    color: props.group?.color ?? '',
  }
  leader.value = null
  legacyLeader.value = {
    name: props.group?.leaderName ?? '',
    phone: props.group?.leaderPhone ?? '',
  }
  sortOrder.value = props.group?.sortOrder
  errors.value = {}
  const leaderId = props.group?.leaderParticipantId
  if (leaderId) {
    const result = await adminRepos.participants.getById(leaderId)
    if (result.ok) leader.value = result.data
  }
}

// Otwarcie dialogu zawsze startuje ze świeżych danych edytowanej grupy.
watch(
  () => props.modelValue,
  (open) => {
    if (open) void resetFromGroup()
  },
)

const onLeaderPicked = (participant: Participant | null): void => {
  leader.value = participant
}

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = groupFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    name: form.value.name.trim(),
    leaderParticipantId: form.value.leaderParticipantId ?? undefined,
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
    // `null` odpina opiekuna (relacja czyszczona jak w `assignParticipants`).
    const payload: Partial<Group> & { leaderParticipantId: string | null } = {
      pilgrimage: props.pilgrimageId,
      name: parsed.data.name,
      leaderParticipantId: form.value.leaderParticipantId,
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
        <ParticipantSelect
          v-model="form.leaderParticipantId"
          :pilgrimage-id="props.pilgrimageId"
          :label="t('groups.leaderName')"
          @picked="onLeaderPicked"
        />
        <div v-if="leader" class="text-body2 q-mb-sm" data-testid="admin-group-leader-contact">
          {{ leader.phone }} · {{ leader.email }}
        </div>
        <div
          v-else-if="legacyLeader.name || legacyLeader.phone"
          class="text-body2 text-grey-7 q-mb-sm"
          data-testid="admin-group-leader-legacy"
        >
          {{ [legacyLeader.name, legacyLeader.phone].filter(Boolean).join(' — ') }}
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
