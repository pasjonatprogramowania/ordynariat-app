<script setup lang="ts">
/**
 * Panel mszy na żywo (ADR-0105, ADR-0112): wspólny UI aplikacji pielgrzyma
 * i panelu organizatora. Odtwarzacz wchodzi z zewnątrz - komponent nie zna
 * Pinii ani źródła transmisji. Wyjście z widoku nie przerywa dźwięku.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type WatchStopHandle } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LiveMassPlayer } from '../composables/useLiveMassPlayer'
import { pairingFromParams, parseLiveMassPairing, type LiveMassPairing } from '../composables/liveMassPairing'
import ChatQrScannerDialog from './chat/ChatQrScannerDialog.vue'

const props = defineProps<{
  player: LiveMassPlayer
  isAuthenticated: boolean
  loginLabel: string
  /** Ścieżka wejścia (`route.fullPath`): `?adres=` / `?zrodlo=serwer` paruje odbiornik (ADR-0114). */
  pairingLink?: string
}>()

const emit = defineEmits<{ login: []; linkConsumed: [] }>()

const { t } = useI18n()

const volume = computed({
  get: () => props.player.volume,
  set: (value: number) => props.player.setVolume(value),
})

const scannerOpen = ref(false)
/** Wynik ostatniego parowania: komunikat sukcesu albo błędu (bez nadpisywania adresu). */
const pairing = ref<LiveMassPairing | 'invalid' | null>(null)

const address = computed({
  get: () => props.player.address,
  set: (value: string) => {
    pairing.value = null
    props.player.setAddress(value)
  },
})

const listenLabel = computed(() =>
  props.player.listening
    ? t('liveMass.stop')
    : props.player.state === 'paused'
      ? t('liveMass.resume')
      : t('liveMass.listen'),
)

const listenIcon = computed(() =>
  props.player.listening ? 'mdi-stop' : props.player.state === 'paused' ? 'mdi-play' : 'mdi-headphones',
)

const listenDisabled = computed(
  () =>
    props.player.source === 'server' &&
    !props.player.live &&
    !props.player.listening &&
    props.player.state !== 'paused',
)

/**
 * Stan połączenia odtwarzacza dla źródła Adres (#664): serwerowy status Icecasta
 * („Brak transmisji”) nie dotyczy strumienia z tunelu nadawcy.
 */
const connection = computed(() => {
  switch (props.player.state) {
    case 'playing':
      return { label: t('liveMass.connected'), color: 'positive', icon: 'mdi-lan-connect' }
    case 'connecting':
    case 'reconnecting':
      return { label: t('liveMass.connectionConnecting'), color: 'primary', icon: 'mdi-lan-pending' }
    case 'paused':
      return { label: t('liveMass.connectionPaused'), color: 'grey-7', icon: 'mdi-pause' }
    case 'error':
      return { label: t('liveMass.connectionError'), color: 'warning', icon: 'mdi-lan-disconnect' }
    default:
      return { label: t('liveMass.connectionReady'), color: 'grey-7', icon: 'mdi-lan' }
  }
})

/** Polling statusu Icecasta tylko dla źródła Serwer - Adres oszczędza sieć i baterię (#664). */
function syncStatusPolling(): void {
  if (props.player.source === 'server') {
    void props.player.refreshStatus()
    props.player.ensureStatusPolling()
  } else {
    props.player.releaseStatusPolling()
  }
}

let stopSourceWatch: WatchStopHandle | null = null

function applyPairing(next: LiveMassPairing | null): void {
  if (next) props.player.pair(next)
  pairing.value = next ?? 'invalid'
}

function onScanned(raw: string): void {
  applyPairing(parseLiveMassPairing(raw))
}

/** Każda dalsza akcja użytkownika zamyka komunikat parowania, żeby nie wisiał nieaktualny. */
function act(action: () => void): void {
  pairing.value = null
  action()
}

onMounted(() => {
  if (props.pairingLink) {
    const fromLink = pairingFromParams(new URL(props.pairingLink, 'https://localhost').searchParams)
    if (fromLink) {
      applyPairing(fromLink === 'invalid' ? null : fromLink)
      emit('linkConsumed')
    }
  }
  syncStatusPolling()
  stopSourceWatch = watch(() => props.player.source, syncStatusPolling)
})

onBeforeUnmount(() => {
  stopSourceWatch?.()
  // Tylko polling - odtwarzanie ma żyć dalej po zmianie zakładki (ADR-0112).
  props.player.releaseStatusPolling()
})
</script>

<template>
  <div class="q-layout-padding utd-live">
    <q-card bordered flat>
      <q-card-section>
        <div class="row items-center justify-between q-gutter-sm">
          <div class="text-h6">{{ t('liveMass.title') }}</div>
          <q-chip
            v-if="player.source === 'server'"
            :color="player.live ? 'negative' : 'grey-7'"
            text-color="white"
            :icon="player.live ? 'mdi-broadcast' : 'mdi-broadcast-off'"
            data-testid="live-mass-status"
          >
            {{ player.live ? t('liveMass.live') : t('liveMass.offline') }}
          </q-chip>
          <q-chip
            v-else
            :color="connection.color"
            text-color="white"
            :icon="connection.icon"
            aria-live="polite"
            data-testid="live-mass-connection"
          >
            {{ connection.label }}
          </q-chip>
        </div>
        <p class="q-mt-sm q-mb-none">{{ t('liveMass.intro') }}</p>
        <div
          v-if="player.source === 'server' && player.live"
          class="text-subtitle1 q-mt-sm"
          data-testid="live-mass-mode"
        >
          {{ player.mode === 'voice' ? t('liveMass.modeVoice') : t('liveMass.modeMachine') }}
        </div>
        <p v-if="player.source === 'server' && !player.live" class="text-caption q-mt-sm q-mb-none">
          {{ t('liveMass.offlineHint') }}
        </p>
      </q-card-section>

      <q-card-section>
        <div class="text-subtitle2 q-mb-sm">{{ t('liveMass.source') }}</div>
        <div class="row q-gutter-sm">
          <q-btn
            class="col utd-live-toggle"
            no-caps
            color="primary"
            :unelevated="player.source === 'server'"
            :outline="player.source !== 'server'"
            :label="t('liveMass.sourceServer')"
            :aria-pressed="player.source === 'server'"
            data-testid="live-mass-source-server"
            @click="act(() => player.setSource('server'))"
          />
          <q-btn
            class="col utd-live-toggle"
            no-caps
            color="primary"
            :unelevated="player.source === 'address'"
            :outline="player.source !== 'address'"
            :label="t('liveMass.sourceAddress')"
            :aria-pressed="player.source === 'address'"
            data-testid="live-mass-source-address"
            @click="act(() => player.setSource('address'))"
          />
        </div>
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-qrcode-scan"
          class="full-width utd-live-toggle q-mt-sm"
          :label="t('liveMass.scanQr')"
          data-testid="live-mass-scan-qr"
          @click="scannerOpen = true"
        />
        <q-banner
          v-if="pairing === 'invalid'"
          class="bg-warning text-white q-mt-sm"
          rounded
          role="alert"
          data-testid="live-mass-scan-error"
        >
          {{ t('liveMass.scanInvalid') }}
        </q-banner>
        <q-banner
          v-else-if="pairing"
          class="bg-positive text-white q-mt-sm"
          rounded
          role="status"
          data-testid="live-mass-paired"
        >
          {{ pairing.source === 'server' ? t('liveMass.pairedServer') : t('liveMass.paired') }}
        </q-banner>
        <template v-if="player.source === 'address'">
          <div class="q-mt-md" data-testid="live-mass-address">
            <q-input
              v-model="address"
              outlined
              type="url"
              inputmode="url"
              autocomplete="url"
              :label="t('liveMass.address')"
              :hint="t('liveMass.addressHint')"
              :error="player.addressError"
              :error-message="t('liveMass.addressInvalid')"
            />
          </div>
          <q-btn
            flat
            no-caps
            color="primary"
            class="utd-live-toggle"
            :label="t('liveMass.clearAddress')"
            data-testid="live-mass-clear-address"
            @click="act(player.clearAddress)"
          />
        </template>
      </q-card-section>

      <q-card-section v-if="player.source === 'server' && !isAuthenticated">
        <q-btn
          unelevated
          no-caps
          color="primary"
          class="full-width utd-live-btn"
          :label="loginLabel"
          data-testid="live-mass-login"
          @click="emit('login')"
        />
      </q-card-section>

      <template v-else>
        <q-card-section>
          <q-btn
            unelevated
            no-caps
            color="primary"
            class="full-width utd-live-btn"
            :icon="listenIcon"
            :label="listenLabel"
            :disable="listenDisabled"
            :loading="player.state === 'connecting'"
            data-testid="live-mass-listen"
            @click="act(player.toggle)"
          />
          <p v-if="player.state === 'connecting'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ t('liveMass.connecting') }}
          </p>
          <p v-if="player.state === 'reconnecting'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ player.awaitingStart ? t('liveMass.awaitingStart') : t('liveMass.reconnecting') }}
          </p>
          <p v-if="player.state === 'paused'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ t('liveMass.paused') }}
          </p>
          <p v-if="player.state === 'playing'" class="text-caption q-mt-sm q-mb-none">
            {{ t('liveMass.lockScreenHint') }}
          </p>
        </q-card-section>

        <q-card-section>
          <div class="row items-center no-wrap q-gutter-sm">
            <q-icon name="mdi-volume-high" size="sm" />
            <q-slider v-model="volume" :min="0" :max="100" :aria-label="t('liveMass.volume')" class="col" />
          </div>
          <q-btn
            v-if="player.wakeLockSupported"
            class="full-width utd-live-toggle q-mt-sm"
            no-caps
            color="primary"
            :unelevated="player.keepAwake"
            :outline="!player.keepAwake"
            :icon="player.keepAwake ? 'mdi-eye-outline' : 'mdi-eye-off-outline'"
            :label="t('liveMass.keepAwake')"
            role="switch"
            :aria-checked="player.keepAwake"
            data-testid="live-mass-keep-awake"
            @click="player.setKeepAwake(!player.keepAwake)"
          />
          <p v-if="player.wakeLockSupported" class="text-caption q-mt-xs q-mb-none">
            {{ t('liveMass.keepAwakeHint') }}
          </p>
        </q-card-section>
      </template>
    </q-card>

    <ChatQrScannerDialog v-model="scannerOpen" :hint="t('liveMass.scanHint')" @scanned="onScanned" />

    <q-banner v-if="player.state === 'error'" class="bg-warning text-white q-mt-md" role="alert">
      {{ player.addressError ? t('liveMass.addressInvalid') : t('liveMass.error') }}
      <template #action>
        <q-btn flat no-caps class="utd-live-btn" :label="t('liveMass.retry')" @click="player.listen" />
      </template>
    </q-banner>
  </div>
</template>

<style scoped>
.utd-live-btn {
  min-height: 56px;
  font-size: var(--fs-lg);
}

.utd-live-toggle {
  min-height: 44px;
}

/* Cel dotykowy 44 px (AGENTS § 14): domyślny tor suwaka ma 28 px wysokości. */
.utd-live :deep(.q-slider__track-container--h) {
  padding: 20px 0;
}
</style>
