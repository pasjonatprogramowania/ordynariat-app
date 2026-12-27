<script setup lang="ts">
/**
 * Mini-pasek transmisji mszy (#617): widoczny poza `/msza`, gdy dźwięk gra
 * albo jest wstrzymany. Ładowany leniwie z `App.vue`, więc nie obciąża startu.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useLiveMassStore } from '@/stores/liveMass'

const { t } = useI18n()
const route = useRoute()
const liveMass = useLiveMassStore()

const visible = computed(() => liveMass.activeInBackground && route.name !== 'msza')

const label = computed(() => {
  if (liveMass.state === 'reconnecting') {
    return liveMass.awaitingStart ? t('liveMass.miniBarAwaitingStart') : t('liveMass.miniBarReconnecting')
  }
  if (liveMass.state === 'paused') return t('liveMass.miniBarPaused')
  return t('liveMass.miniBarPlaying')
})
</script>

<template>
  <div
    v-if="visible"
    class="utd-live-mini row items-center no-wrap q-px-sm q-py-xs"
    data-testid="live-mass-mini-bar"
  >
    <q-icon name="mdi-broadcast" size="sm" class="q-mr-sm text-primary" aria-hidden="true" />
    <span class="utd-live-mini__label ellipsis col" aria-live="polite">{{ label }}</span>
    <q-btn
      flat
      no-caps
      color="primary"
      class="utd-live-mini__btn"
      :label="t('liveMass.backToMass')"
      :to="{ name: 'msza' }"
      data-testid="live-mass-mini-open"
    />
    <q-btn
      v-if="liveMass.state === 'paused'"
      flat
      no-caps
      color="primary"
      class="utd-live-mini__btn"
      icon="mdi-play"
      :label="t('liveMass.resume')"
      data-testid="live-mass-mini-resume"
      @click="liveMass.listen"
    />
    <q-btn
      v-else
      flat
      no-caps
      color="primary"
      class="utd-live-mini__btn"
      icon="mdi-stop"
      :label="t('liveMass.stop')"
      data-testid="live-mass-mini-stop"
      @click="liveMass.stop"
    />
  </div>
</template>

<style scoped>
.utd-live-mini {
  min-height: 56px;
  margin-bottom: 8px;
  border: 1px solid var(--q-border);
  border-radius: 12px;
  background: var(--q-surface);
  color: var(--q-text);
}

.utd-live-mini__label {
  font-size: var(--fs-md);
}

/* Cel dotykowy 44 px (AGENTS § 14). */
.utd-live-mini__btn {
  min-width: 44px;
  min-height: 44px;
}
</style>
