<script setup lang="ts">
/**
 * Pasek odtwarzacza nagrań (ADR-0065). Komponent tylko prezentuje stan
 * i zgłasza akcje; stan odtwarzania trzyma `useAudioPlayer` w widoku.
 */
import { useI18n } from 'vue-i18n'
import { formatTime } from './formatTime'
import { PLAYBACK_RATES, type PlaybackRate } from './useAudioPlayer'

defineProps<{
  title: string
  playing: boolean
  currentTime: number
  duration: number
  rate: PlaybackRate
  hasPrevious: boolean
  hasNext: boolean
}>()

const emit = defineEmits<{
  toggle: []
  seek: [seconds: number]
  setRate: [rate: PlaybackRate]
  previous: []
  next: []
}>()

const { t } = useI18n()
</script>

<template>
  <q-card
    flat
    bordered
    class="recording-player"
    role="region"
    :aria-label="t('recordings.player')"
    data-testid="recording-player"
  >
    <div class="row items-center justify-between no-wrap">
      <div class="text-subtitle2 ellipsis" data-testid="recording-player-title">{{ title }}</div>
      <span class="text-caption q-ml-sm" data-testid="recording-time">
        {{ formatTime(currentTime) }} / {{ formatTime(duration) }}
      </span>
    </div>
    <q-slider
      :model-value="currentTime"
      :min="0"
      :max="duration > 0 ? duration : 1"
      :label="false"
      :aria-label="t('recordings.seek')"
      data-testid="recording-seek"
      @update:model-value="(value: number | null) => emit('seek', value ?? 0)"
    />
    <div class="row items-center justify-between q-gutter-sm">
      <div class="row no-wrap items-center q-gutter-xs">
        <q-btn
          round
          flat
          class="touch-target"
          icon="mdi-skip-previous"
          :disable="!hasPrevious"
          :aria-label="t('recordings.previous')"
          data-testid="recording-previous"
          @click="emit('previous')"
        />
        <q-btn
          round
          unelevated
          color="primary"
          class="touch-target"
          :icon="playing ? 'mdi-pause' : 'mdi-play'"
          :aria-label="playing ? t('recordings.pause') : t('recordings.play')"
          data-testid="recording-toggle"
          @click="emit('toggle')"
        />
        <q-btn
          round
          flat
          class="touch-target"
          icon="mdi-skip-next"
          :disable="!hasNext"
          :aria-label="t('recordings.next')"
          data-testid="recording-next"
          @click="emit('next')"
        />
      </div>
      <div class="row no-wrap q-gutter-xs" role="group" :aria-label="t('recordings.speed')">
        <q-btn
          v-for="value in PLAYBACK_RATES"
          :key="value"
          no-caps
          :outline="value !== rate"
          :unelevated="value === rate"
          :color="value === rate ? 'primary' : 'grey-7'"
          class="touch-target"
          :label="`${value}×`"
          :aria-pressed="value === rate ? 'true' : 'false'"
          :data-testid="`recording-rate-${value}`"
          @click="emit('setRate', value)"
        />
      </div>
    </div>
  </q-card>
</template>

<style scoped>
.recording-player {
  position: sticky;
  bottom: 0;
  padding: 8px 16px calc(8px + env(safe-area-inset-bottom));
  z-index: 1;
}

.touch-target {
  min-width: 44px;
  min-height: 44px;
}
</style>
