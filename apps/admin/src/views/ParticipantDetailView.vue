<script setup lang="ts">
/**
 * Pełny rekord uczestnika (E3-05): dane kontaktowe, zgody z datą i wersją
 * treści, dane szczególnej kategorii i edycja w dialogu.
 *
 * Pełny e-mail jest widoczny wyłącznie tutaj, nigdy na liście (RODO).
 * Otwarcie rekordu przez `getById` tworzy wpis `view_participant` w API.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import { formatPhonePl } from '@ordynariat/shared'
import type { Group, Participant, Pilgrimage } from '@ordynariat/shared'
import ParticipantEditDialog from '@/components/ParticipantEditDialog.vue'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { participantStatusColor, participantStatusKey, showsPesel } from '@/utils/participants'
import { formatDateTime, formatDayMonthYear } from '@/utils/dates'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
/** Opiekun (ADR-0042): odczyt rekordu, bez edycji i bez wniosku o usunięcie. */
const canEdit = computed(() => session.canEdit)

const participantId = computed(() => String(route.params.id ?? route.params.participantId ?? ''))
/** Pielgrzymka pochodzi z rekordu uczestnika, nie z adresu (trasa E3-01). */
const pilgrimageId = computed(() => participant.value?.pilgrimage ?? context.activeId)

const participant = ref<Participant | null>(null)
const pilgrimage = ref<Pilgrimage | null>(null)
const groups = ref<Group[]>([])
const loading = ref(false)
const error = ref('')
const editOpen = ref(false)

const groupName = computed(() => {
  const id = participant.value?.group
  if (!id) return t('participants.noGroup')
  return groups.value.find((group) => group.id === id)?.name ?? t('participants.noGroup')
})

const showPesel = computed(() => showsPesel(pilgrimage.value?.collectPesel, participant.value?.pesel))

const consents = computed(() => {
  const current = participant.value
  if (!current) return []
  return [
    { key: 'processing', granted: current.consentProcessing },
    { key: 'health', granted: current.consentHealth },
    { key: 'image', granted: current.consentImage },
  ] as const
})

const load = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    if (!participantId.value) {
      error.value = t('participants.notFound')
      return
    }
    const record = await adminRepos.participants.getById(participantId.value)
    if (!record.ok) {
      error.value = record.error.message
      return
    }
    participant.value = record.data
    const pilgrimageRecord = await adminRepos.pilgrimages.getById(record.data.pilgrimage)
    if (pilgrimageRecord.ok) pilgrimage.value = pilgrimageRecord.data
    const groupList = await adminRepos.groups.list(record.data.pilgrimage)
    if (groupList.ok) groups.value = groupList.data
  } finally {
    loading.value = false
  }
}

const onSaved = (updated: Participant): void => {
  participant.value = updated
}

/* ------------------------- wniosek o usunięcie (E3-14) ------------------------- */

const deletionNote = ref('')
const requestingDeletion = ref(false)

const requestDeletion = async (): Promise<void> => {
  const current = participant.value
  if (!current) return
  requestingDeletion.value = true
  try {
    const result = await adminRepos.consents.requestDeletion(current.id, deletionNote.value.trim())
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    participant.value = result.data
    deletionNote.value = ''
    await adminRepos.accessLogs.logClientEvent({
      action: 'request_deletion',
      pilgrimageId: current.pilgrimage,
      count: 1,
    })
    Notify.create({ type: 'positive', message: t('participants.requestDeletionDone') })
  } finally {
    requestingDeletion.value = false
  }
}

onMounted(() => {
  void load()
})

// Formularz otwarty = nie nadpisujemy pól w trakcie edycji; konflikt obsłuży 409.
useRefreshOnResume(() => {
  if (!editOpen.value) return load()
})
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-participant-detail">
    <div class="row items-center q-gutter-sm q-mb-md">
      <q-btn
        flat
        dense
        no-caps
        icon="mdi-arrow-left"
        color="primary"
        class="utd-back-flush"
        :label="t('participants.backToList')"
        :to="{ name: 'admin-participants', params: { id: pilgrimageId } }"
      />
      <q-space />
      <q-btn
        v-if="participant && canEdit"
        color="primary"
        no-caps
        icon="mdi-pencil"
        :label="t('common.edit')"
        @click="editOpen = true"
      />
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="load" />
      </template>
    </q-banner>

    <q-inner-loading :showing="loading" />

    <template v-if="participant">
      <div class="row items-center q-gutter-sm q-mb-md">
        <h2 class="text-h5 q-ma-none">{{ participant.firstName }} {{ participant.lastName }}</h2>
        <q-badge :color="participantStatusColor(participant.status)" data-testid="admin-participant-status">
          {{ t(participantStatusKey(participant.status)) }}
        </q-badge>
      </div>

      <div class="row q-col-gutter-md">
        <div class="col-12 col-md-6">
          <q-card flat bordered>
            <q-card-section>
              <div class="text-subtitle1 q-mb-sm">{{ t('participants.contactData') }}</div>
              <q-list dense>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.email') }}</q-item-label>
                    <q-item-label data-testid="admin-participant-email">{{ participant.email }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.phone') }}</q-item-label>
                    <q-item-label>{{ formatPhonePl(participant.phone) }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.group') }}</q-item-label>
                    <q-item-label>{{ groupName }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.birthDate') }}</q-item-label>
                    <q-item-label>{{ formatDayMonthYear(participant.birthDate) }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.address') }}</q-item-label>
                    <q-item-label>{{ participant.address || '—' }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.shirtSize') }}</q-item-label>
                    <q-item-label>{{ participant.shirtSize || '—' }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item v-if="showPesel">
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.pesel') }}</q-item-label>
                    <q-item-label>{{ participant.pesel }}</q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.emergencyContact') }}</q-item-label>
                    <q-item-label>
                      {{ participant.emergencyContactName || '—' }}
                      <span v-if="participant.emergencyContactPhone">
                        · {{ participant.emergencyContactPhone }}
                      </span>
                    </q-item-label>
                  </q-item-section>
                </q-item>
                <q-item>
                  <q-item-section>
                    <q-item-label caption>{{ t('participants.notes') }}</q-item-label>
                    <q-item-label class="white-space-pre-wrap">{{ participant.notes || '—' }}</q-item-label>
                  </q-item-section>
                </q-item>
              </q-list>
            </q-card-section>
          </q-card>
        </div>

        <div class="col-12 col-md-6">
          <q-card flat bordered class="q-mb-md">
            <q-card-section data-testid="admin-participant-consents">
              <div class="text-subtitle1 q-mb-sm">{{ t('participants.consents') }}</div>
              <q-list dense>
                <q-item v-for="consent in consents" :key="consent.key">
                  <q-item-section avatar>
                    <q-icon
                      :name="consent.granted ? 'mdi-check-circle' : 'mdi-close-circle'"
                      :color="consent.granted ? 'positive' : 'grey'"
                    />
                  </q-item-section>
                  <q-item-section>
                    {{ t(`participants.consent.${consent.key}`) }}
                  </q-item-section>
                </q-item>
              </q-list>
              <div
                v-if="participant.consentVersion || participant.consentAt"
                class="text-caption text-grey-7 q-mt-sm"
              >
                {{
                  t('participants.consentMeta', {
                    version: participant.consentVersion || '—',
                    date: formatDateTime(participant.consentAt) || '—',
                  })
                }}
              </div>
            </q-card-section>
          </q-card>

          <q-card
            v-if="canEdit"
            flat
            bordered
            class="q-mb-md"
            data-testid="admin-participant-request-deletion"
          >
            <q-card-section>
              <div class="text-subtitle1 q-mb-sm">{{ t('participants.requestDeletion') }}</div>
              <q-banner v-if="participant.deletionRequestedAt" dense class="bg-warning text-black q-mb-sm">
                {{ t('participants.deletionRequested') }}:
                {{ formatDateTime(participant.deletionRequestedAt) }}
              </q-banner>
              <q-input
                v-model="deletionNote"
                :label="t('participants.requestDeletionNote')"
                type="textarea"
                outlined
                dense
                class="q-mb-sm"
              />
              <q-btn
                color="negative"
                outline
                no-caps
                :loading="requestingDeletion"
                :disable="Boolean(participant.deletionRequestedAt)"
                :label="t('participants.requestDeletion')"
                @click="requestDeletion"
              />
            </q-card-section>
          </q-card>

          <q-card v-if="participant.healthNotes" flat bordered class="q-mb-md">
            <q-card-section>
              <div class="text-subtitle1 q-mb-sm">{{ t('participants.healthData') }}</div>
              <q-banner dense class="bg-warning text-black q-mb-sm">
                {{ t('participants.healthWarning') }}
              </q-banner>
              <p class="white-space-pre-wrap q-mb-none">{{ participant.healthNotes }}</p>
            </q-card-section>
          </q-card>

          <q-card flat bordered>
            <q-card-section>
              <div class="text-subtitle1 q-mb-sm">{{ t('participants.metadata') }}</div>
              <div class="text-caption text-grey-7">
                {{ t('participants.createdAt') }}: {{ formatDateTime(participant.createdAt) || '—' }}
              </div>
              <div class="text-caption text-grey-7">
                {{ t('participants.updatedAt') }}: {{ formatDateTime(participant.updatedAt) || '—' }}
              </div>
            </q-card-section>
          </q-card>
        </div>
      </div>

      <ParticipantEditDialog
        v-if="canEdit"
        v-model="editOpen"
        :participant="participant"
        :groups="groups"
        @saved="onSaved"
        @refresh="load"
      />
    </template>
  </div>
</template>
