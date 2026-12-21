<script setup lang="ts">
/**
 * Msza na żywo (ADR-0105, ADR-0112): odbiornik transmisji tłumaczenia mszy
 * nadawanego przez organizatora. Odtwarzacz żyje w `useLiveMassStore`, więc
 * wyjście z widoku nie przerywa dźwięku; tutaj tylko UI i sterowanie.
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useSessionStore } from '@/stores/session'
import { useLiveMassStore } from '@/stores/liveMass'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const liveMass = useLiveMassStore()

const volume = computed({
  get: () => liveMass.volume,
  set: (value: number) => liveMass.setVolume(value),
})

const listenLabel = computed(() =>
  liveMass.listening
    ? t('liveMass.stop')
    : liveMass.state === 'paused'
      ? t('liveMass.resume')
      : t('liveMass.listen'),
)

const listenIcon = computed(() =>
  liveMass.listening ? 'mdi-stop' : liveMass.state === 'paused' ? 'mdi-play' : 'mdi-headphones',
)

const listenDisabled = computed(
  () => liveMass.source === 'server' && !liveMass.live && !liveMass.listening && liveMass.state !== 'paused',
)

onMounted(() => {
  void liveMass.refreshStatus()
  liveMass.ensureStatusPolling()
})

onBeforeUnmount(() => {
  // Tylko polling - odtwarzanie ma żyć dalej po zmianie zakładki (ADR-0112).
  liveMass.releaseStatusPolling()
})
</script>

<template>
  <div class="q-layout-padding utd-live">
    <q-card bordered flat>
      <q-card-section>
        <div class="row items-center justify-between q-gutter-sm">
          <div class="text-h6">{{ t('liveMass.title') }}</div>
          <q-chip
            :color="liveMass.live ? 'negative' : 'grey-7'"
            text-color="white"
            :icon="liveMass.live ? 'mdi-broadcast' : 'mdi-broadcast-off'"
            data-testid="live-mass-status"
          >
            {{ liveMass.live ? t('liveMass.live') : t('liveMass.offline') }}
          </q-chip>
        </div>
        <p class="q-mt-sm q-mb-none">{{ t('liveMass.intro') }}</p>
        <div v-if="liveMass.live" class="text-subtitle1 q-mt-sm" data-testid="live-mass-mode">
          {{ liveMass.mode === 'voice' ? t('liveMass.modeVoice') : t('liveMass.modeMachine') }}
        </div>
        <p v-if="!liveMass.live" class="text-caption q-mt-sm q-mb-none">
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
            :unelevated="liveMass.source === 'server'"
            :outline="liveMass.source !== 'server'"
            :label="t('liveMass.sourceServer')"
            :aria-pressed="liveMass.source === 'server'"
            data-testid="live-mass-source-server"
            @click="liveMass.setSource('server')"
          />
          <q-btn
            class="col utd-live-toggle"
            no-caps
            color="primary"
            :unelevated="liveMass.source === 'address'"
            :outline="liveMass.source !== 'address'"
            :label="t('liveMass.sourceAddress')"
            :aria-pressed="liveMass.source === 'address'"
            data-testid="live-mass-source-address"
            @click="liveMass.setSource('address')"
          />
        </div>
        <template v-if="liveMass.source === 'address'">
          <div class="q-mt-md" data-testid="live-mass-address">
            <q-input
              v-model="liveMass.address"
              outlined
              type="url"
              inputmode="url"
              autocomplete="url"
              :label="t('liveMass.address')"
              :hint="t('liveMass.addressHint')"
              :error="liveMass.addressError"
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
            @click="liveMass.clearAddress"
          />
        </template>
      </q-card-section>

      <q-card-section v-if="liveMass.source === 'server' && !session.isAuthenticated">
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
            :icon="listenIcon"
            :label="listenLabel"
            :disable="listenDisabled"
            :loading="liveMass.state === 'connecting'"
            data-testid="live-mass-listen"
            @click="liveMass.toggle"
          />
          <p v-if="liveMass.state === 'connecting'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ t('liveMass.connecting') }}
          </p>
          <p
            v-if="liveMass.state === 'reconnecting'"
            class="text-caption q-mt-sm q-mb-none"
            aria-live="polite"
          >
            {{ t('liveMass.reconnecting') }}
          </p>
          <p v-if="liveMass.state === 'paused'" class="text-caption q-mt-sm q-mb-none" aria-live="polite">
            {{ t('liveMass.paused') }}
          </p>
          <p v-if="liveMass.state === 'playing'" class="text-caption q-mt-sm q-mb-none">
            {{ t('liveMass.lockScreenHint') }}
          </p>
        </q-card-section>

        <q-card-section>
          <div class="row items-center no-wrap q-gutter-sm">
            <q-icon name="mdi-volume-high" size="sm" />
            <q-slider v-model="volume" :min="0" :max="100" :aria-label="t('liveMass.volume')" class="col" />
          </div>
          <q-btn
            v-if="liveMass.wakeLockSupported"
            class="full-width utd-live-toggle q-mt-sm"
            no-caps
            color="primary"
            :unelevated="liveMass.keepAwake"
            :outline="!liveMass.keepAwake"
            :icon="liveMass.keepAwake ? 'mdi-eye-outline' : 'mdi-eye-off-outline'"
            :label="t('liveMass.keepAwake')"
            role="switch"
            :aria-checked="liveMass.keepAwake"
            data-testid="live-mass-keep-awake"
            @click="liveMass.setKeepAwake(!liveMass.keepAwake)"
          />
          <p v-if="liveMass.wakeLockSupported" class="text-caption q-mt-xs q-mb-none">
            {{ t('liveMass.keepAwakeHint') }}
          </p>
        </q-card-section>
      </template>
    </q-card>

    <q-banner v-if="liveMass.state === 'error'" class="bg-warning text-white q-mt-md" role="alert">
      {{ liveMass.addressError ? t('liveMass.addressInvalid') : t('liveMass.error') }}
      <template #action>
        <q-btn flat no-caps class="utd-live-btn" :label="t('liveMass.retry')" @click="liveMass.listen" />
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
