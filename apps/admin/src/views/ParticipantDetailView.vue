<script setup lang="ts">
/**
 * Karta uczestnika (E3-14) - pełny rekord: e-mail jawny, grupa, zgody,
 * dane o zdrowiu w osobnej sekcji z ostrzeżeniem, PESEL tylko przy fladze
 * `collectPesel` pielgrzymki.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { ConsentEntry, Group, Participant, Pilgrimage } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { participantStatusColor, participantStatusKey } from '@/utils/participants'
import ParticipantAdminEditDialog from '@/components/participants/ParticipantAdminEditDialog.vue'

const { t, locale } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const participantId = computed(() => String(route.params.id))
const participant = ref<Participant | null>(null)
const pilgrimage = ref<Pilgrimage | null>(null)
const groups = ref<Group[]>([])
const consents = ref<ConsentEntry[]>([])
const loading = ref(false)
const error = ref('')

const editOpen = ref(false)
const note = ref('')
const requestBusy = ref(false)

const groupName = computed(
  (): string =>
    groups.value.find((g) => g.id === participant.value?.group)?.name ?? t('participants.noGroup'),
)

/** Data akceptacji w lokalnej strefie czasowej przeglądarki. */
const formatLocal = (iso: string | undefined): string => {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(locale.value)
}

const fetchAll = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const result = await session.repos.participants.getById(participantId.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    participant.value = result.data

    const pilgrimageResult = await session.repos.pilgrimages.getById(result.data.pilgrimage)
    if (pilgrimageResult.ok) pilgrimage.value = pilgrimageResult.data

    const groupResult = await session.repos.groups.list(result.data.pilgrimage)
    if (groupResult.ok) groups.value = groupResult.data

    const consentResult = await session.repos.consents.list({
      pilgrimageId: result.data.pilgrimage,
      page: 1,
      perPage: 500,
    })
    if (consentResult.ok) {
      consents.value = consentResult.data.items.filter((entry) => entry.participantId === participantId.value)
    }
  } finally {
    loading.value = false
  }
}

/** Wniosek o usunięcie + wpis `request_deletion` w logu dostępu. */
const requestDeletion = async (): Promise<void> => {
  if (!participant.value) return
  requestBusy.value = true
  try {
    const result = await session.repos.consents.requestDeletion(participant.value.id, note.value.trim())
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    await session.repos.accessLogs.logClientEvent({
      action: 'request_deletion',
      pilgrimageId: participant.value.pilgrimage,
      details: participant.value.id,
    })
    participant.value = result.data
    Notify.create({ type: 'positive', message: t('participants.requestDeletionDone') })
  } finally {
    requestBusy.value = false
  }
}

onMounted(async () => {
  await context.load()
  await fetchAll()
})
</script>

<template>
  <q-page padding data-testid="admin-participant-detail">
    <h1 class="text-h5 q-mb-md">{{ t('participants.detailTitle') }}</h1>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchAll" />
      </template>
    </q-banner>

    <div v-if="loading">{{ t('common.loading') }}</div>

    <template v-if="participant">
      <q-card class="q-mb-md">
        <q-card-section>
          <div class="text-h6">{{ participant.lastName }} {{ participant.firstName }}</div>
          <q-badge :color="participantStatusColor(participant.status)">
            {{ t(participantStatusKey(participant.status)) }}
          </q-badge>
          <q-list dense>
            <q-item
              ><q-item-section>{{ t('participants.email') }}: {{ participant.email }}</q-item-section></q-item
            >
            <q-item
              ><q-item-section>{{ t('participants.phone') }}: {{ participant.phone }}</q-item-section></q-item
            >
            <q-item
              ><q-item-section>{{ t('participants.group') }}: {{ groupName }}</q-item-section></q-item
            >
            <q-item v-if="participant.birthDate">
              <q-item-section>{{ t('participants.birthDate') }}: {{ participant.birthDate }}</q-item-section>
            </q-item>
            <q-item v-if="pilgrimage?.collectPesel && participant.pesel">
              <q-item-section>{{ t('participants.pesel') }}: {{ participant.pesel }}</q-item-section>
            </q-item>
            <q-item v-if="participant.shirtSize">
              <q-item-section>{{ t('participants.shirtSize') }}: {{ participant.shirtSize }}</q-item-section>
            </q-item>
            <q-item>
              <q-item-section>
                {{ t('participants.emergencyContact') }}: {{ participant.emergencyContactName ?? '' }}
                {{ participant.emergencyContactPhone ?? '' }}
              </q-item-section>
            </q-item>
            <q-item v-if="participant.notes">
              <q-item-section>{{ t('participants.notes') }}: {{ participant.notes }}</q-item-section>
            </q-item>
            <q-item v-if="participant.deletionRequestedAt">
              <q-item-section class="text-negative">
                {{ t('participants.deletionRequested') }}: {{ formatLocal(participant.deletionRequestedAt) }}
              </q-item-section>
            </q-item>
          </q-list>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn outline no-caps color="primary" :label="t('common.edit')" @click="editOpen = true" />
        </q-card-actions>
      </q-card>

      <q-card class="q-mb-md" data-testid="admin-participant-consents">
        <q-card-section>
          <div class="text-subtitle1">{{ t('participants.consents') }}</div>
          <q-list dense>
            <q-item v-for="entry in consents" :key="entry.id">
              <q-item-section>
                {{ t(`consents.types.${entry.type}`) }} — {{ entry.textVersion }} —
                {{ formatLocal(entry.acceptedAt) }} ({{ t(`consents.sources.${entry.source}`) }})
              </q-item-section>
            </q-item>
          </q-list>
          <p v-if="consents.length === 0" class="text-caption">{{ t('consents.empty') }}</p>
        </q-card-section>
      </q-card>

      <q-card class="q-mb-md">
        <q-card-section>
          <div class="text-subtitle1">{{ t('participants.healthNotes') }}</div>
          <q-banner dense class="bg-warning text-black q-mb-sm">
            {{ t('participants.healthWarning') }}
          </q-banner>
          <p>{{ participant.healthNotes ?? '' }}</p>
        </q-card-section>
      </q-card>

      <q-card>
        <q-card-section>
          <div class="text-subtitle1">{{ t('participants.requestDeletion') }}</div>
          <q-input
            v-model="note"
            :label="t('participants.requestDeletionNote')"
            outlined
            dense
            type="textarea"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            outline
            no-caps
            color="negative"
            :label="t('participants.requestDeletion')"
            :loading="requestBusy"
            @click="requestDeletion"
          />
        </q-card-actions>
      </q-card>

      <ParticipantAdminEditDialog
        v-model="editOpen"
        :participant="participant"
        :groups="groups"
        @saved="
          (updated) => {
            participant = updated
          }
        "
      />
    </template>
  </q-page>
</template>
