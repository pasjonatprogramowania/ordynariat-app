<script setup lang="ts">
/**
 * Moje konto administratora - odpowiednik zakładki „Konto" u pielgrzyma.
 * Zmienia imię i telefon (`auth.updateProfile`). E-mail służy do logowania kodem
 * i jest tylko do odczytu - zmiana adresu idzie przez Użytkowników.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Notify } from 'quasar'
import ChatSecurityCard from '@ordynariat/ui/ChatSecurityCard.vue'
import ChatE2eeQrApproveDialog from '@ordynariat/ui/ChatE2eeQrApproveDialog.vue'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminChatStore } from '@/stores/chat'
import { useAdminViewModeStore } from '@/stores/viewMode'

const { t } = useI18n()
const router = useRouter()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
const chat = useAdminChatStore()

const name = ref('')
const phone = ref('')
const busy = ref(false)
const error = ref('')
const nameError = ref('')
const logoutAllDialogOpen = ref(false)
const logoutAllBusy = ref(false)
const qrApproveOpen = ref(false)

// Status zabezpieczeń czatu jest aktualny dopiero po zapytaniu silnika E2E.
if (session.isAuthenticated) void chat.refreshE2eeBackupStatus()

const readOnly = computed(() => viewMode.isPreview || !session.canEdit)

/** Dane formularza wczytują się przy zmianie konta; ponowne wczytanie sesji tego samego konta nie kasuje wpisanego imienia. */
watch(
  () => session.user?.id,
  () => {
    name.value = session.user?.name ?? ''
    phone.value = session.user?.phone ?? ''
  },
  { immediate: true },
)

const save = async (): Promise<void> => {
  const trimmedName = name.value.trim()
  nameError.value = trimmedName ? '' : t('accountAdmin.nameRequired')
  if (!trimmedName) return

  busy.value = true
  error.value = ''
  try {
    const result = await adminRepos.auth.updateProfile({
      name: trimmedName,
      phone: phone.value.trim(),
    })
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    session.updateUser({ name: result.data.name, phone: result.data.phone })
    Notify.create({ type: 'positive', message: t('accountAdmin.saved') })
  } finally {
    busy.value = false
  }
}

const confirmLogoutAll = async (): Promise<void> => {
  if (logoutAllBusy.value) return
  logoutAllBusy.value = true
  error.value = ''
  try {
    const result = await session.logoutAllDevices()
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    logoutAllDialogOpen.value = false
    Notify.create({ type: 'positive', message: t('accountAdmin.logoutAllDone') })
    await router?.replace({ name: 'admin-login' })
  } finally {
    logoutAllBusy.value = false
  }
}

// Silnik czatu nie ma jeszcze passkey — mówimy wprost zamiast martwego przycisku.
const onSetupPasskey = (): void => {
  Notify.create({ type: 'info', message: t('chatSecurity.passkeyUnavailable') })
}
const onOpenQrScanner = (): void => {
  qrApproveOpen.value = true
}
const onDisableAutoRecovery = async (): Promise<void> => {
  if (await chat.disableE2eeAutoRecovery()) {
    Notify.create({
      type: 'positive',
      message: t('chatSecurity.autoRecoveryDisabled', 'Automatyczny odzysk wyłączony.'),
    })
  }
}
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-account">
    <div class="text-h6 q-mb-sm">{{ t('accountAdmin.title') }}</div>
    <p class="text-body2 q-mb-md">{{ t('accountAdmin.hint') }}</p>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
    </q-banner>

    <div class="account-form">
      <div class="account-email">
        <div class="text-caption">{{ t('accountAdmin.email') }}</div>
        <div data-testid="admin-account-email">{{ session.user?.email ?? '—' }}</div>
      </div>

      <q-input
        v-model="name"
        :readonly="readOnly"
        :label="t('accountAdmin.name')"
        :error="Boolean(nameError)"
        :error-message="nameError"
        outlined
        stack-label
        data-testid="admin-account-name"
      />
      <q-input
        v-model="phone"
        :readonly="readOnly"
        type="tel"
        inputmode="tel"
        autocomplete="tel"
        :label="t('accountAdmin.phone')"
        outlined
        stack-label
        data-testid="admin-account-phone"
      />
    </div>

    <div v-if="!readOnly" class="account-actions q-mt-md">
      <q-btn
        color="primary"
        no-caps
        class="full-width account-touch"
        :label="t('common.save')"
        :loading="busy"
        data-testid="admin-account-save"
        @click="save"
      />
    </div>

    <ChatSecurityCard
      v-if="session.isAuthenticated"
      class="q-mt-lg"
      :auto-recovery-enabled="chat.e2eeBackupStatus?.autoRecoveryEnabled ?? false"
      :has-passkey="chat.e2eeBackupStatus?.hasPasskey ?? false"
      :storage-persistent="chat.e2eeStoragePersisted"
      :busy="chat.e2eeBusy"
      :load-emergency-code="chat.loadE2eeEmergencyCode"
      @setup-passkey="onSetupPasskey"
      @open-qr-scanner="onOpenQrScanner"
      @disable-auto-recovery="onDisableAutoRecovery"
    />
    <ChatE2eeQrApproveDialog v-model="qrApproveOpen" :approve-pairing="chat.approveE2eeQrPairing" />

    <q-card v-if="session.isAuthenticated" flat bordered class="q-pa-md q-mt-lg">
      <div class="text-subtitle1 text-weight-medium">{{ t('accountAdmin.logoutAllTitle') }}</div>
      <p class="text-body2 q-mt-xs q-mb-md">{{ t('accountAdmin.logoutAllHint') }}</p>
      <q-btn
        outline
        color="negative"
        no-caps
        class="full-width account-touch"
        :label="t('accountAdmin.logoutAllButton')"
        data-testid="admin-account-logout-all"
        @click="logoutAllDialogOpen = true"
      />
    </q-card>

    <q-dialog v-model="logoutAllDialogOpen" persistent data-testid="admin-account-logout-all-dialog">
      <q-card style="min-width: 320px; max-width: 440px">
        <q-card-section>
          <div class="text-h6">{{ t('accountAdmin.logoutAllTitle') }}</div>
        </q-card-section>
        <q-card-section class="q-pt-none">{{ t('accountAdmin.logoutAllConfirm') }}</q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            no-caps
            class="account-touch"
            :label="t('common.cancel')"
            @click="logoutAllDialogOpen = false"
          />
          <q-btn
            color="negative"
            no-caps
            class="account-touch"
            :label="t('accountAdmin.logoutAllButton')"
            :loading="logoutAllBusy"
            data-testid="admin-account-logout-all-confirm"
            @click="confirmLogoutAll"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
/* Cel dotyku 44x44 px (AGENTS § 14.1). */
.account-touch {
  min-height: 44px;
}

.account-form {
  display: grid;
  gap: 12px;
}

.account-email {
  overflow-wrap: anywhere;
}

.account-actions {
  position: sticky;
  bottom: 0;
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
