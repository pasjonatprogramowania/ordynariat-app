<script setup lang="ts">
/** Moje konto - dane z API: użytkownik i jego zapis (status, grupa). Bez mocków. */
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { notifyLater } from '@/app/notifyLater'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import type { Participant } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'
import { useDataExport } from '@/features/account/composables/useDataExport'
import { useConsentWithdrawal } from '@/features/account/composables/useConsentWithdrawal'
import DeleteAccountDialog from '@/features/account/components/DeleteAccountDialog.vue'

const { t } = useI18n()
const session = useSessionStore()
const dataExport = useDataExport()
const consent = useConsentWithdrawal()

const mySignup = ref<Participant | null>(null)
const groupName = ref('')
const deleteOpen = ref(false)
const edit = reactive({
  phone: '',
  shirtSize: '' as string,
  emergencyContactName: '',
  emergencyContactPhone: '',
})
const savingContact = ref(false)
const shirtSizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']

const exportData = async (): Promise<void> => {
  const result = await dataExport.download()
  notifyLater({
    type: result.ok ? 'positive' : 'negative',
    message: result.ok ? t('account.exportDone', { count: result.count }) : t('account.exportError'),
  })
}

const withdrawConsent = async (kind: 'processing' | 'health' | 'image' | 'marketing'): Promise<void> => {
  const result = await consent.withdraw(kind, mySignup.value?.id)
  if (!result.ok) {
    notifyLater({ type: 'negative', message: result.error.message })
    return
  }
  notifyLater({
    type: 'positive',
    message: result.data.suggestAccountDeletion
      ? t('account.withdrawSuggestDeletion')
      : t('account.withdrawDone'),
  })
  await loadMine()
}

const onDeleted = (): void => {
  mySignup.value = null
  deleteOpen.value = false
  notifyLater({ type: 'positive', message: t('account.delete.done') })
}

/** Własny zapis pielgrzyma - jego status i grupa (F-11). */
const loadMine = async (): Promise<void> => {
  if (!session.isAuthenticated || !session.userId) return
  await session.refreshUser()
  const repos = await session.loadRepos()
  const result = await repos.participants.getMine(session.userId)
  if (result.ok) {
    mySignup.value = result.data[0] ?? null
    if (mySignup.value?.group) {
      const group = await repos.groups.getById(mySignup.value.group)
      if (group.ok) groupName.value = group.data.name
    }
  }
}

const saveContact = async (): Promise<void> => {
  if (!mySignup.value) return
  savingContact.value = true
  try {
    const repos = await session.loadRepos()
    const result = await repos.participants.update(mySignup.value.id, {
      phone: edit.phone,
      shirtSize: (edit.shirtSize || null) as Participant['shirtSize'],
      emergencyContactName: edit.emergencyContactName,
      emergencyContactPhone: edit.emergencyContactPhone,
    })
    notifyLater({
      type: result.ok ? 'positive' : 'negative',
      message: result.ok ? t('account.saved') : result.error.message,
    })
  } finally {
    savingContact.value = false
  }
}

onMounted(() => void loadMine())

const statusLabel = computed(() => {
  const status = mySignup.value?.status
  if (!status) return ''
  return t(`signup.status.${status}`)
})
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('account.title') }}</h1>

    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('account.notLoggedIn')"
      :action-label="t('account.loginCta')"
      @action="$router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <q-card flat bordered class="q-pa-md q-mb-md">
        <div class="row items-center q-gutter-md">
          <q-icon name="mdi-account-circle" color="primary" size="40px" />
          <div>
            <p class="text-body1 text-weight-bold">{{ session.user?.name ?? session.user?.email }}</p>
            <p class="text-body2 text-grey-7">{{ session.user?.email }}</p>
          </div>
        </div>
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md">
        <p class="text-body2">
          {{ t('account.status') }}: <strong>{{ statusLabel }}</strong>
        </p>
        <p v-if="groupName" class="text-body2">
          {{ t('account.group') }}: <strong>{{ groupName }}</strong>
        </p>
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md">
        <p class="text-subtitle2 q-mb-sm">{{ t('account.editTitle') }}</p>
        <p
          v-if="!mySignup.status || mySignup.status !== 'cancelled'"
          class="text-caption text-grey-8 q-mb-sm"
        >
          {{ t('account.editHint') }}
        </p>
        <q-input v-model="edit.phone" :label="t('signup.phone')" type="tel" outlined dense class="q-mb-sm" />
        <q-select
          v-model="edit.shirtSize"
          :options="shirtSizes"
          :label="t('signup.shirtSize')"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-input
          v-model="edit.emergencyContactName"
          :label="t('signup.emergencyName')"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-input
          v-model="edit.emergencyContactPhone"
          :label="t('signup.emergencyPhone')"
          type="tel"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-btn
          color="primary"
          no-caps
          :loading="savingContact"
          :label="t('common.save')"
          data-testid="account-save-contact"
          @click="saveContact"
        />
      </q-card>
      <div class="row q-gutter-sm q-mb-md">
        <q-btn
          color="primary"
          no-caps
          data-testid="account-export-button"
          :loading="dataExport.busy.value"
          :label="t('account.exportData')"
          @click="exportData"
        />
        <q-btn outline color="primary" no-caps :label="t('nav.signup')" :to="{ name: 'zapis' }" />
      </div>

      <q-card flat bordered class="q-pa-md q-mb-md">
        <p class="text-subtitle2 q-mb-sm">{{ t('account.consentsTitle') }}</p>
        <p class="text-caption text-grey-8 q-mb-sm">{{ t('account.consentsHint') }}</p>
        <div class="row q-gutter-sm">
          <q-btn
            flat
            color="primary"
            no-caps
            size="sm"
            data-testid="consent-withdraw"
            :loading="consent.busy.value"
            :label="t('account.withdrawProcessing')"
            @click="withdrawConsent('processing')"
          />
          <q-btn
            flat
            color="primary"
            no-caps
            size="sm"
            :label="t('account.withdrawMarketing')"
            @click="withdrawConsent('marketing')"
          />
        </div>
      </q-card>

      <div class="row q-gutter-sm">
        <q-btn flat color="negative" no-caps :label="t('nav.logout')" @click="session.logout()" />
        <q-btn
          outline
          color="negative"
          no-caps
          data-testid="account-delete-button"
          :label="t('account.deleteAccount')"
          @click="deleteOpen = true"
        />
      </div>

      <DeleteAccountDialog v-model="deleteOpen" :email="session.user?.email ?? ''" @deleted="onDeleted" />
    </template>
  </q-page>
</template>
