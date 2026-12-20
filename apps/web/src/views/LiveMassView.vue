<script setup lang="ts">
/**
 * Msza na żywo (ADR-0105): odbiornik transmisji tłumaczenia mszy nadawanego przez organizatora.
 * Widok pokazuje stan transmisji i odtwarza strumień audio z biletem z API;
 * telefon nie pobiera żadnych modeli.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { LiveMassMode } from '@ordynariat/api-client'
import { sessionClient, useSessionStore } from '@/stores/session'

type PlayerState = 'idle' | 'connecting' | 'playing' | 'reconnecting' | 'error'
type Source = 'server' | 'address'

const STATUS_POLL_MS = 10_000
const RECONNECT_DELAY_MS = 3_000
const MAX_RECONNECTS = 5
const ADDRESS_KEY = 'ordynariat.liveMass.address'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()

const live = ref(false)
const mode = ref<LiveMassMode>('machine')
const state = ref<PlayerState>('idle')
const source = ref<Source>('server')
const address = ref(localStorage.getItem(ADDRESS_KEY) ?? '')
const addressError = ref(false)
const volume = ref(100)
const audio = ref<HTMLAudioElement | null>(null)
let pollTimer: ReturnType<typeof setInterval> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnects = 0
/** Każde Słuchaj/Zatrzymaj unieważnia lotne żądanie biletu. */
let attempt = 0

const listening = computed(() => state.value !== 'idle' && state.value !== 'error')

const refreshStatus = async (): Promise<void> => {
  const repos = await session.loadRepos().catch(() => null)
  const res = repos ? await repos.liveMass.status() : null
  if (res?.ok) {
    live.value = res.data.live
    mode.value = res.data.mode
  }
}

const clearReconnect = (): void => {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = null
}

const normalizedAddress = (): string | null => {
  const value = address.value.trim()
  return value.startsWith('https://') && value.length > 'https://'.length ? value : null
}

const connect = async (): Promise<void> => {
  const current = ++attempt
  const el = audio.value
  if (!el) {
    state.value = 'error'
    return
  }
  let url: string
  if (source.value === 'address') {
    const value = normalizedAddress()
    if (!value) {
      addressError.value = true
      state.value = 'error'
      return
    }
    url = value
  } else {
    const repos = await session.loadRepos().catch(() => null)
    const res = repos ? await repos.liveMass.ticket() : null
    if (current !== attempt) return
    if (!res?.ok) {
      state.value = 'error'
      return
    }
    url = new URL(res.data.streamUrl, sessionClient.url).href
  }
  el.src = url
  el.volume = volume.value / 100
  try {
    await el.play()
  } catch {
    if (current === attempt) state.value = 'error'
  }
}

const listen = (): void => {
  clearReconnect()
  reconnects = 0
  if (source.value === 'address') {
    const value = normalizedAddress()
    if (!value) {
      addressError.value = true
      state.value = 'error'
      return
    }
    addressError.value = false
    localStorage.setItem(ADDRESS_KEY, value)
  }
  state.value = 'connecting'
  void connect()
}

const setSource = (next: Source): void => {
  if (source.value === next) return
  stop()
  source.value = next
  addressError.value = false
}

const clearAddress = (): void => {
  address.value = ''
  addressError.value = false
  localStorage.removeItem(ADDRESS_KEY)
}

const stop = (): void => {
  attempt++
  clearReconnect()
  const el = audio.value
  if (el) {
    el.pause()
    el.removeAttribute('src')
    el.load()
  }
  state.value = 'idle'
}

const toggle = (): void => (listening.value ? stop() : listen())

const onPlaying = (): void => {
  reconnects = 0
  state.value = 'playing'
}

/** Zerwany strumień (słaby zasięg, koniec transmisji): nowy bilet po chwili, z limitem prób. */
const onDropped = (): void => {
  if (state.value !== 'playing' && state.value !== 'connecting') return
  if (reconnects >= MAX_RECONNECTS) {
    stop()
    state.value = 'error'
    return
  }
  reconnects++
  state.value = 'reconnecting'
  clearReconnect()
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    void connect()
  }, RECONNECT_DELAY_MS)
}

watch(volume, (value) => {
  if (audio.value) audio.value.volume = value / 100
})

/** Przyciski odtwarzacza na ekranie blokady (Android, iOS). */
const setupMediaSession = (): void => {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t('liveMass.title'), artist: 'Ordynariat' })
    navigator.mediaSession.setActionHandler('play', listen)
    navigator.mediaSession.setActionHandler('pause', stop)
    navigator.mediaSession.setActionHandler('stop', stop)
  } catch {
    // Przeglądarka bez pełnego Media Session API - odtwarzanie działa bez przycisków na ekranie blokady.
  }
}

onMounted(() => {
  void refreshStatus()
  pollTimer = setInterval(() => void refreshStatus(), STATUS_POLL_MS)
  setupMediaSession()
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
  stop()
})
</script>

<template>
  <div class="q-layout-padding utd-live">
    <q-card bordered flat>
      <q-card-section>
        <div class="row items-center justify-between q-gutter-sm">
          <div class="text-h6">{{ t('liveMass.title') }}</div>
          <q-chip
            :color="live ? 'negative' : 'grey-7'"
            text-color="white"
            :icon="live ? 'mdi-broadcast' : 'mdi-broadcast-off'"
            data-testid="live-mass-status"
          >
            {{ live ? t('liveMass.live') : t('liveMass.offline') }}
          </q-chip>
        </div>
        <p class="q-mt-sm q-mb-none">{{ t('liveMass.intro') }}</p>
        <div v-if="live" class="text-subtitle1 q-mt-sm" data-testid="live-mass-mode">
          {{ mode === 'voice' ? t('liveMass.modeVoice') : t('liveMass.modeMachine') }}
        </div>
        <p v-if="!live" class="text-caption q-mt-sm q-mb-none">{{ t('liveMass.offlineHint') }}</p>
      </q-card-section>

      <q-card-section>
        <div class="text-subtitle2 q-mb-sm">{{ t('liveMass.source') }}</div>
        <div class="row q-gutter-sm">
          <q-btn
            class="col utd-live-toggle"
            no-caps
            color="primary"
            :unelevated="source === 'server'"
            :outline="source !== 'server'"
            :label="t('liveMass.sourceServer')"
            :aria-pressed="source === 'server'"
            data-testid="live-mass-source-server"
            @click="setSource('server')"
          />
          <q-btn
            class="col utd-live-toggle"
            no-caps
            color="primary"
            :unelevated="source === 'address'"
            :outline="source !== 'address'"
            :label="t('liveMass.sourceAddress')"
            :aria-pressed="source === 'address'"
            data-testid="live-mass-source-address"
            @click="setSource('address')"
          />
        </div>
        <template v-if="source === 'address'">
          <div class="q-mt-md" data-testid="live-mass-address">
            <q-input
              v-model="address"
              outlined
              type="url"
              inputmode="url"
              autocomplete="url"
              :label="t('liveMass.address')"
              :hint="t('liveMass.addressHint')"
              :error="addressError"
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
            @click="clearAddress"
          />
        </template>
      </q-card-section>

      <q-card-section v-if="source === 'server' && !session.isAuthenticated">
        <q-btn
          unelevated
          no-caps
          color="primary"
          class="full-width utd-live-btn"
          :label="t('account.loginCta')"
          data-testid="live-mass-login"
          @click="router.push({ name: 'logowanie' })"
        />
      </q-card-section>

      <template v-else>
        <q-card-section>
          <q-btn
            unelevated
            no-caps
            color="primary"
            class="full-width utd-live-btn"
            :icon="listening ? 'mdi-stop' : 'mdi-headphones'"
            :label="listening ? t('liveMass.stop') : t('liveMass.listen')"
            :disable="source === 'server' && !live && !listening"
            :loading="state === 'connecting'"
            data-testid="live-mass-listen"
            @click="toggle"
          />
          <p v-if="state === 'connecting'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ t('liveMass.connecting') }}
          </p>
          <p v-if="state === 'reconnecting'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ t('liveMass.reconnecting') }}
          </p>
          <p v-if="state === 'playing'" class="text-caption q-mt-sm q-mb-none">
            {{ t('liveMass.lockScreenHint') }}
          </p>
        </q-card-section>

        <q-card-section>
          <div class="row items-center no-wrap q-gutter-sm">
            <q-icon name="mdi-volume-high" size="sm" />
            <q-slider v-model="volume" :min="0" :max="100" :aria-label="t('liveMass.volume')" class="col" />
          </div>
        </q-card-section>
      </template>
    </q-card>

    <q-banner v-if="state === 'error'" class="bg-warning text-white q-mt-md" role="alert">
      {{ addressError ? t('liveMass.addressInvalid') : t('liveMass.error') }}
      <template #action>
        <q-btn flat no-caps class="utd-live-btn" :label="t('liveMass.retry')" @click="listen" />
      </template>
    </q-banner>

    <audio
      ref="audio"
      preload="none"
      data-testid="live-mass-audio"
      @playing="onPlaying"
      @error="onDropped"
      @ended="onDropped"
      @stalled="onDropped"
    />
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
