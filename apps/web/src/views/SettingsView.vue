<script setup lang="ts">
/** Ustawienia - motyw, rozmiar tekstu i powiadomienia (P-05). */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import ChatSecurityCard from '@ordynariat/ui/ChatSecurityCard.vue'
import ChatE2eeQrApproveDialog from '@ordynariat/ui/ChatE2eeQrApproveDialog.vue'
import { notifyLater } from '@/app/notifyLater'
import { useChatStore } from '@/stores/chat'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { FONT_SCALES, MAP_HEIGHT_DEFAULT, MAP_HEIGHT_MAX, MAP_HEIGHT_MIN, useUiStore } from '@/stores/ui'
import { isPushSupported } from '@/pwa/push'
import PushToggle from '@/features/settings/components/PushToggle.vue'
import BottomNavSettings from '@/features/settings/components/BottomNavSettings.vue'
import MenuTabsSettings from '@/features/settings/components/MenuTabsSettings.vue'

const { t } = useI18n()
const router = useRouter()
const ui = useUiStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const chat = useChatStore()
/** W APK push webowy nie działa - karta z samym tytułem byłaby martwa (A-11). */
const pushAvailable = isPushSupported()
const fontOptions = FONT_SCALES.map((value) => ({ label: `${value}%`, value }))
const logoutAllDialogOpen = ref(false)
const logoutAllBusy = ref(false)
const qrApproveOpen = ref(false)

// Status zabezpieczeń czatu jest aktualny dopiero po zapytaniu silnika E2E.
if (session.isAuthenticated) void chat.refreshE2eeBackupStatus()

/** Suwak emituje null, gdy nie ma wartości - wtedy zostaje zapisana wysokość (#366). */
const onMapHeightInput = (value: number | null): void => {
  if (value !== null) ui.setMapHeight(value)
}

const confirmLogoutAll = async (): Promise<void> => {
  if (logoutAllBusy.value) return
  logoutAllBusy.value = true
  try {
    const result = await session.logoutAllDevices()
    if (!result.ok) {
      notifyLater({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    logoutAllDialogOpen.value = false
    notifyLater({ type: 'positive', message: t('settings.logoutAllDone') })
    await router?.replace({ name: 'logowanie' })
  } finally {
    logoutAllBusy.value = false
  }
}

// Silnik czatu nie ma jeszcze passkey — mówimy wprost zamiast martwego przycisku.
const onSetupPasskey = (): void => {
  notifyLater({ type: 'info', message: t('chatSecurity.passkeyUnavailable') })
}
const onOpenQrScanner = (): void => {
  qrApproveOpen.value = true
}
const onDisableAutoRecovery = async (): Promise<void> => {
  if (await chat.disableE2eeAutoRecovery()) {
    notifyLater({
      type: 'positive',
      message: t('chatSecurity.autoRecoveryDisabled', 'Automatyczny odzysk wyłączony.'),
    })
  }
}
</script>

<template>
  <div class="q-layout-padding settings-page">
    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-theme-light-dark" color="primary" size="28px" />
        <div class="col">
          <h2 class="text-body1 text-weight-bold q-ma-none">{{ t('settings.theme') }}</h2>
          <p class="text-body1">{{ ui.dark ? t('settings.themeDark') : t('settings.themeLight') }}</p>
        </div>
        <q-btn outline color="primary" no-caps :label="t('settings.toggleTheme')" @click="ui.toggleDark()" />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-format-size" color="primary" size="28px" />
        <div class="col">
          <h2 class="text-body1 text-weight-bold q-ma-none">{{ t('settings.fontSize') }}</h2>
          <p class="text-caption text-grey-7">{{ t('settings.fontSizeHint') }}</p>
        </div>
        <q-select
          :model-value="ui.fontScale"
          name="font-size"
          :options="fontOptions"
          emit-value
          map-options
          outlined
          class="settings-select"
          :aria-label="t('settings.fontSize')"
          @update:model-value="ui.setFontScale"
        />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-map-outline" color="primary" size="28px" />
        <div class="col">
          <h2 class="text-body1 text-weight-bold q-ma-none">{{ t('settings.mapHeight') }}</h2>
          <p class="text-body2 text-grey-8 map-height-hint">{{ t('settings.mapHeightHint') }}</p>
        </div>
      </div>
      <q-slider
        :model-value="ui.mapHeight"
        :min="MAP_HEIGHT_MIN"
        :max="MAP_HEIGHT_MAX"
        :step="5"
        label
        label-always
        :label-value="`${ui.mapHeight}%`"
        color="primary"
        :aria-label="t('settings.mapHeight')"
        class="q-mt-sm map-height-slider"
        @update:model-value="onMapHeightInput"
      />
      <q-btn
        flat
        no-caps
        color="primary"
        icon="mdi-restore"
        :label="t('settings.mapHeightReset', { value: MAP_HEIGHT_DEFAULT })"
        class="q-btn--action"
        :disable="ui.mapHeight === MAP_HEIGHT_DEFAULT"
        data-testid="map-height-reset"
        @click="ui.setMapHeight(MAP_HEIGHT_DEFAULT)"
      />
    </q-card>

    <BottomNavSettings />

    <MenuTabsSettings />

    <q-card v-if="pushAvailable && pilgrimage.active?.id" flat bordered class="q-pa-md q-mt-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-bullhorn" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('calendar.pushTitle') }}</p>
        </div>
      </div>
      <PushToggle
        :pilgrimage-id="pilgrimage.active.id"
        :privacy-policy-url="pilgrimage.active.privacyPolicyUrl"
      />
    </q-card>

    <ChatSecurityCard
      v-if="session.isAuthenticated"
      class="q-mt-md"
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

    <q-card v-if="session.isAuthenticated" flat bordered class="q-pa-md q-mt-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-logout" color="negative" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold q-ma-none">{{ t('settings.logoutAllTitle') }}</p>
          <p class="text-body2 text-grey-8 q-ma-none">{{ t('settings.logoutAllHint') }}</p>
        </div>
        <q-btn
          outline
          color="negative"
          no-caps
          class="q-btn--action"
          :label="t('settings.logoutAllButton')"
          data-testid="settings-logout-all"
          @click="logoutAllDialogOpen = true"
        />
      </div>
    </q-card>

    <q-dialog v-model="logoutAllDialogOpen" persistent data-testid="settings-logout-all-dialog">
      <q-card style="min-width: 320px; max-width: 440px">
        <q-card-section>
          <div class="text-h6">{{ t('settings.logoutAllTitle') }}</div>
        </q-card-section>
        <q-card-section class="q-pt-none">{{ t('settings.logoutAllConfirm') }}</q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            no-caps
            class="q-btn--action"
            :label="t('common.cancel')"
            @click="logoutAllDialogOpen = false"
          />
          <q-btn
            color="negative"
            no-caps
            class="q-btn--action"
            :label="t('settings.logoutAllButton')"
            :loading="logoutAllBusy"
            data-testid="settings-logout-all-confirm"
            @click="confirmLogoutAll"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
/* Desktop: panel ustawień nie rozciąga się na całą szerokość treści. */
.settings-page {
  max-width: 760px;
  margin: 0 auto;
}

.settings-select {
  min-width: 110px;
}

.map-height-hint {
  max-width: 480px;
  font-size: var(--fs-md);
  line-height: 1.4;
  text-wrap: pretty;
}

.map-height-slider {
  max-width: 480px;
}

/* Dotyk: tor suwaka min. 44 px wysokości (AGENTS.md § 14). */
.map-height-slider :deep(.q-slider__track-container) {
  padding: 20px 0;
}

/* Wartość % musi być czytelna dla osób 30–70 lat (16 px, nie 12 px). */
.map-height-slider :deep(.q-slider__text) {
  font-size: var(--fs-md);
}

/*
 * Ciemny motyw: etykieta suwaka ma tło `currentColor` = jasny akcent
 * (#93A7B1), więc domyślny biały tekst daje 2,4:1. Ciemny token daje 6:1.
 */
body.body--dark .map-height-slider :deep(.q-slider__text) {
  color: var(--q-dark);
}
</style>
