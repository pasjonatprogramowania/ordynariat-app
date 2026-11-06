<script setup lang="ts">
/**
 * Samoobsługa RODO w „Moim koncie” (R-04, PR-09): eksport danych,
 * lista zgód z wersją i datą, wycofanie zgody i usunięcie konta.
 *
 * Eksport obejmuje wyłącznie dane zalogowanego użytkownika i nie trafia
 * do logów - plik powstaje lokalnie z odpowiedzi API.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Participant } from '@ordynariat/shared'
import { notifyLater } from '@/app/notifyLater'
import DeleteAccountDialog from './DeleteAccountDialog.vue'
import { useConsentWithdrawal, type ConsentKind } from '../composables/useConsentWithdrawal'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{
  participant: Participant | null
  email: string
  marketing: boolean
}>()

const emit = defineEmits<{
  changed: []
  deleted: []
}>()

const { t } = useI18n()
const session = useSessionStore()
const { busy, withdraw } = useConsentWithdrawal()

interface ConsentRow {
  kind: ConsentKind
  label: string
  granted: boolean
  version?: string
  at?: string
}

const consents = computed<ConsentRow[]>(() => {
  const participant = props.participant
  return [
    {
      kind: 'processing',
      label: t('account.rodo.processing'),
      granted: participant?.consentProcessing === true,
      version: participant?.consentVersion,
      at: participant?.consentAt,
    },
    {
      kind: 'health',
      label: t('account.rodo.health'),
      granted: participant?.consentHealth === true,
      version: participant?.consentVersion,
      at: participant?.consentAt,
    },
    {
      kind: 'image',
      label: t('account.rodo.image'),
      granted: participant?.consentImage === true,
      version: participant?.consentVersion,
      at: participant?.consentAt,
    },
    {
      kind: 'marketing',
      label: t('account.rodo.marketing'),
      granted: props.marketing,
    },
  ]
})

const formatDate = (value?: string): string => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('pl-PL')
}

const meta = (row: ConsentRow): string => {
  const date = formatDate(row.at)
  if (!row.version && !date) return ''
  return t('account.rodo.consentMeta', { version: row.version ?? '—', date: date || '—' })
}

const exporting = ref(false)
const suggestedDeletion = ref(false)

const exportData = async (): Promise<void> => {
  exporting.value = true
  try {
    const repos = await session.loadRepos()
    const result = await repos.gdpr.exportMyData()
    if (!result.ok) {
      notifyLater({ type: 'negative', message: t('account.rodo.exportError') })
      return
    }
    const url = URL.createObjectURL(result.data.blob)
    const link = document.createElement('a')
    link.href = url
    link.download = result.data.filename
    link.click()
    URL.revokeObjectURL(url)
    notifyLater({
      type: 'positive',
      message: t('account.rodo.exportDone', { count: result.data.recordCount }),
    })
  } finally {
    exporting.value = false
  }
}

const pendingConsent = ref<ConsentRow | null>(null)
const withdrawOpen = ref(false)

const askWithdraw = (row: ConsentRow): void => {
  pendingConsent.value = row
  withdrawOpen.value = true
}

const confirmWithdraw = async (): Promise<void> => {
  const row = pendingConsent.value
  if (!row) return
  const result = await withdraw(row.kind, props.participant?.id)
  if (!result.ok || !result.data.withdrawn) {
    notifyLater({ type: 'negative', message: t('account.rodo.withdrawError') })
    return
  }
  if (result.data.suggestAccountDeletion) suggestedDeletion.value = true
  withdrawOpen.value = false
  notifyLater({ type: 'positive', message: t('account.rodo.withdrawDone') })
  emit('changed')
}

const deleteOpen = ref(false)

const onDeleted = (): void => {
  deleteOpen.value = false
  emit('deleted')
}
</script>

<template>
  <q-card flat bordered class="q-pa-md q-mb-md" data-testid="account-privacy">
    <p class="text-subtitle2 q-mb-xs">{{ t('account.rodo.title') }}</p>
    <p class="text-caption text-grey-8 q-mb-md">{{ t('account.rodo.hint') }}</p>

    <q-btn
      outline
      color="primary"
      no-caps
      icon="mdi-download"
      class="q-btn--action q-mb-xs"
      data-testid="account-export"
      :loading="exporting"
      :label="t('account.rodo.export')"
      @click="exportData"
    />
    <p class="text-caption text-grey-8 q-mb-md">{{ t('account.rodo.exportHint') }}</p>

    <p class="text-subtitle2 q-mb-sm">{{ t('account.rodo.consentsTitle') }}</p>
    <q-list bordered separator class="q-mb-md">
      <q-item v-for="row in consents" :key="row.kind" :data-testid="`consent-row-${row.kind}`">
        <q-item-section>
          <q-item-label>{{ row.label }}</q-item-label>
          <q-item-label caption>
            {{ row.granted ? t('account.rodo.granted') : t('account.rodo.notGranted') }}
            <template v-if="row.granted && meta(row)"> · {{ meta(row) }}</template>
          </q-item-label>
        </q-item-section>
        <q-item-section v-if="row.granted" side>
          <q-btn
            flat
            no-caps
            color="negative"
            class="q-btn--action"
            :data-testid="`consent-withdraw-${row.kind}`"
            :label="t('account.rodo.withdraw')"
            @click="askWithdraw(row)"
          />
        </q-item-section>
      </q-item>
    </q-list>

    <q-banner v-if="suggestedDeletion" dense class="bg-warning text-black q-mb-md" role="status">
      {{ t('account.rodo.suggestDeletion') }}
    </q-banner>

    <p class="text-subtitle2 q-mb-xs">{{ t('account.rodo.deleteTitle') }}</p>
    <p class="text-caption text-grey-8 q-mb-sm">{{ t('account.rodo.deleteHint') }}</p>
    <q-btn
      outline
      color="negative"
      no-caps
      icon="mdi-account-remove-outline"
      class="q-btn--action"
      data-testid="account-delete-start"
      :label="t('account.rodo.delete')"
      @click="deleteOpen = true"
    />
  </q-card>

  <q-dialog v-model="withdrawOpen" persistent>
    <q-card class="q-pa-md" style="min-width: 320px; max-width: 480px">
      <q-card-section class="text-h6">{{ t('account.rodo.withdrawTitle') }}</q-card-section>
      <q-card-section class="text-body2">
        {{ t('account.rodo.withdrawConfirm', { consent: pendingConsent?.label ?? '' }) }}
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="withdrawOpen = false" />
        <q-btn
          color="negative"
          no-caps
          data-testid="consent-withdraw-confirm"
          :loading="busy"
          :label="t('account.rodo.withdraw')"
          @click="confirmWithdraw"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>

  <DeleteAccountDialog v-model="deleteOpen" :email="email" @deleted="onDeleted" />
</template>
