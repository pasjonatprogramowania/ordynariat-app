<script setup lang="ts">
/**
 * Tryb „Msza” (issue #409, ADR-0070): napisy PL ze słuchu, offline.
 *
 * Widok publiczny, leniwie ładowany. Modele pobierane wyłącznie po kliknięciu;
 * dźwięk jest przetwarzany w Web Workerze i nigdy nie opuszcza urządzenia.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { LIVE_MODELS_ESTIMATED_MB, type LiveSourceLang } from '@ordynariat/shared'
import { useElapsedSeconds } from '@/composables/useElapsedSeconds'
import { useLiveTranslation } from '@/composables/useLiveTranslation'
import ModelDownloadControls from '@/components/ModelDownloadControls.vue'
import { useModelDownloadsStore } from '@/stores/modelDownloads'

const { t } = useI18n()
const {
  status,
  modelsReady,
  downloadStage,
  activeStage,
  subtitles,
  error,
  sourceLang,
  fontScale,
  showOriginal,
  autoScroll,
  latencyMs,
  droppedCount,
  wakeLockActive,
  isBusy,
  isSessionActive,
  checkModels,
  downloadModels,
  clearModels,
  start,
  pause,
  resume,
  stop,
  setFontScale,
  toggleOriginal,
  scrollToLatest,
  handleScroll,
} = useLiveTranslation()

// Karta modeli zwija się po pobraniu; użytkownik może ją rozwinąć (zmiana języka, usuwanie).
const modelsExpanded = ref(true)
watch(modelsReady, (ready) => (modelsExpanded.value = !ready), { immediate: true })

// Pobieranie modeli żyje w store i trwa po zmianie zakładki (ADR-0073).
const downloads = useModelDownloadsStore()
const downloadShown = computed(() => ['downloading', 'paused', 'error'].includes(downloads.jobs.live.state))

const panel = ref<HTMLElement | null>(null)
const confirmClear = ref(false)

const polishNames = new Intl.DisplayNames(['pl'], { type: 'language' })
const languageOptions: { value: LiveSourceLang; label: string }[] = [
  { value: 'fr', label: polishNames.of('fr') ?? 'francuski' },
  { value: 'en', label: polishNames.of('en') ?? 'angielski' },
  { value: 'it', label: polishNames.of('it') ?? 'włoski' },
  { value: 'de', label: polishNames.of('de') ?? 'niemiecki' },
  { value: 'es', label: polishNames.of('es') ?? 'hiszpański' },
]

const loadingElapsed = useElapsedSeconds(() => status.value === 'loading')
const loadingStageLabel = computed(() =>
  activeStage?.value === 'loading-mt' ? t('liveMass.stageLoadingMt') : t('liveMass.stageLoadingStt'),
)
const processingLabel = computed(() => {
  if (activeStage?.value === 'transcribing') return t('liveMass.stageTranscribing')
  if (activeStage?.value === 'translating') return t('liveMass.stageTranslating')
  return ''
})
const processingEta = computed(() => {
  if (activeStage?.value === 'transcribing') return t('liveMass.etaTranscribing')
  if (activeStage?.value === 'translating') return t('liveMass.etaTranslating')
  return ''
})

const latest = computed(() => subtitles.value[subtitles.value.length - 1] ?? null)
const statusLabel = computed(() => {
  if (status.value === 'downloading' || status.value === 'checking' || status.value === 'loading') {
    return t('liveMass.loading')
  }
  if (status.value === 'listening') return t('liveMass.listening')
  if (status.value === 'paused') return t('liveMass.paused')
  return t('liveMass.idle')
})
const latencyText = computed(() =>
  latencyMs.value > 0 ? t('liveMass.latency', { s: (latencyMs.value / 1000).toFixed(1) }) : '',
)
const translatedStyle = computed(() => ({
  fontSize: `${(1.45 * fontScale.value).toFixed(2)}rem`,
  lineHeight: '1.45',
}))

// Lista jest przycinana do 200 elementów, więc jej długość przestaje rosnąć: śledzimy ostatni napis.
watch(latest, async (subtitle) => {
  if (!subtitle || !autoScroll.value) return
  await nextTick()
  scrollToLatest(panel.value)
})

function onPanelScroll(event: Event): void {
  handleScroll(event.target)
}

function confirmClearModels(): void {
  confirmClear.value = false
  clearModels()
}

function resumeScroll(): void {
  autoScroll.value = true
  scrollToLatest(panel.value)
}

onMounted(checkModels)
</script>

<template>
  <div class="q-layout-padding utd-live">
    <q-card bordered flat class="q-mb-md" data-testid="live-mass-models-card">
      <q-card-section>
        <div class="row items-center justify-between q-gutter-sm">
          <div class="text-h6">{{ t('liveMass.modelsTitle') }}</div>
          <div class="row items-center no-wrap">
            <q-chip
              :color="modelsReady ? 'positive' : 'grey-7'"
              text-color="white"
              data-testid="live-mass-models-status"
            >
              {{ modelsReady ? t('liveMass.modelsReady') : t('liveMass.modelsMissing') }}
            </q-chip>
            <q-btn
              flat
              round
              class="utd-live-toggle"
              :icon="modelsExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
              :aria-label="modelsExpanded ? t('liveMass.collapseModels') : t('liveMass.expandModels')"
              :aria-expanded="modelsExpanded"
              data-testid="live-mass-models-toggle"
              @click="modelsExpanded = !modelsExpanded"
            />
          </div>
        </div>
        <div v-show="modelsExpanded" data-testid="live-mass-models-details">
          <p class="text-body2 q-mt-sm q-mb-none">
            {{ t('liveMass.modelsHint', { size: LIVE_MODELS_ESTIMATED_MB }) }}
          </p>
          <p class="text-caption q-mt-xs q-mb-none">{{ t('liveMass.privacy') }}</p>

          <q-select
            v-model="sourceLang"
            outlined
            emit-value
            map-options
            class="q-mt-md"
            :options="languageOptions"
            :label="t('liveMass.sourceLang')"
            :disable="isSessionActive || isBusy"
            data-testid="live-mass-source-lang"
          />
        </div>

        <ModelDownloadControls
          kind="live"
          :stage-label="downloadStage === 'stt' ? t('liveMass.stageStt') : t('liveMass.stageMt')"
        />
      </q-card-section>

      <q-card-actions class="q-px-md q-pb-md q-gutter-sm">
        <q-btn
          v-if="!modelsReady && !downloadShown"
          color="primary"
          no-caps
          icon="mdi-download"
          :label="t('liveMass.download')"
          :disable="isBusy || downloads.activeKind !== null"
          data-testid="live-mass-download-btn"
          @click="downloadModels"
        />
        <q-btn
          v-else-if="modelsReady"
          outline
          color="negative"
          no-caps
          icon="mdi-delete-outline"
          :label="t('liveMass.clear')"
          :disable="isSessionActive || isBusy"
          data-testid="live-mass-clear-btn"
          @click="confirmClear = true"
        />
        <q-btn
          v-if="modelsReady && !isSessionActive && status !== 'loading'"
          color="primary"
          no-caps
          icon="mdi-microphone"
          :label="t('liveMass.start')"
          :disable="isBusy"
          data-testid="live-mass-start-btn"
          @click="start"
        />
      </q-card-actions>
    </q-card>

    <q-dialog v-model="confirmClear">
      <q-card>
        <q-card-section>
          <div class="text-h6">{{ t('liveMass.clearConfirmTitle') }}</div>
          <p class="text-body2 q-mt-sm q-mb-none">{{ t('liveMass.clearConfirmBody') }}</p>
        </q-card-section>
        <q-card-actions align="right" class="q-px-md q-pb-md q-gutter-sm">
          <q-btn flat no-caps :label="t('common.cancel')" @click="confirmClear = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('liveMass.clear')"
            data-testid="live-mass-clear-confirm"
            @click="confirmClearModels"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert" data-testid="live-mass-error">
      {{ error }}
      <template #action>
        <q-btn
          flat
          no-caps
          class="utd-live-toggle"
          :label="t('liveMass.retry')"
          data-testid="live-mass-retry-btn"
          @click="modelsReady ? start() : downloadModels()"
        />
      </template>
    </q-banner>
    <q-banner
      v-else-if="!modelsReady && !downloadShown"
      class="bg-warning text-white q-mb-md"
      role="status"
      data-testid="live-mass-missing-banner"
    >
      {{ t('liveMass.downloadFirst') }}
    </q-banner>

    <q-card v-if="status === 'loading'" bordered flat class="q-mb-md" data-testid="live-mass-loading">
      <q-card-section class="row items-center q-gutter-sm">
        <q-spinner color="primary" size="28px" />
        <div class="col">
          <div role="status" aria-live="polite">{{ loadingStageLabel }}</div>
          <div class="text-caption">
            {{ t('liveMass.etaLoading') }} · {{ t('liveMass.elapsed', { seconds: loadingElapsed }) }}
          </div>
        </div>
        <q-btn
          outline
          color="negative"
          no-caps
          icon="mdi-stop"
          :label="t('liveMass.stop')"
          data-testid="live-mass-stop-btn"
          @click="stop"
        />
      </q-card-section>
    </q-card>

    <q-card v-if="isSessionActive || subtitles.length > 0" flat class="utd-live-panel bg-black text-white">
      <div class="row items-center q-px-md q-pt-md q-gutter-xs">
        <q-chip
          :color="status === 'listening' ? 'positive' : 'grey-8'"
          text-color="white"
          :icon="status === 'listening' ? 'mdi-record' : 'mdi-pause'"
          data-testid="live-mass-state"
        >
          {{ statusLabel }}
        </q-chip>
        <q-chip v-if="latencyText" color="grey-9" text-color="white" data-testid="live-mass-latency">
          {{ latencyText }}
        </q-chip>
        <q-chip v-if="wakeLockActive" color="grey-9" text-color="white" icon="mdi-eye-outline">
          {{ t('liveMass.wakeLock') }}
        </q-chip>
        <q-space />
        <q-toggle
          :model-value="showOriginal"
          color="white"
          :label="t('liveMass.showOriginal')"
          data-testid="live-mass-original-toggle"
          @update:model-value="toggleOriginal"
        />
      </div>

      <p v-if="droppedCount > 0" class="text-caption q-px-md q-mb-none text-grey-5">
        {{ t('liveMass.dropped', { count: droppedCount }) }}
      </p>
      <div
        v-if="processingLabel && isSessionActive"
        class="row items-center q-px-md q-pt-xs q-gutter-xs text-caption text-grey-4"
        role="status"
        aria-live="polite"
        data-testid="live-mass-processing"
      >
        <q-spinner color="white" size="14px" aria-hidden="true" />
        <span>{{ processingLabel }} · {{ processingEta }}</span>
      </div>

      <div
        ref="panel"
        class="utd-live-subtitles q-px-md q-py-md"
        data-testid="live-mass-subtitles"
        @scroll="onPanelScroll"
      >
        <div v-if="subtitles.length === 0" class="text-body1 text-grey-4">
          {{ t('liveMass.empty') }}
        </div>
        <article
          v-for="subtitle in subtitles"
          :key="subtitle.id"
          class="q-mb-md"
          data-testid="live-mass-subtitle"
        >
          <p v-if="showOriginal" class="utd-live-source text-grey-5 q-mb-xs">
            {{ subtitle.sourceText }}
          </p>
          <p class="utd-live-translation q-ma-none" :style="translatedStyle">
            {{ subtitle.translatedText }}
          </p>
        </article>
      </div>

      <p class="utd-visually-hidden" aria-live="polite">{{ latest?.translatedText ?? '' }}</p>

      <div class="utd-live-controls row items-center justify-between q-pa-md q-gutter-sm bg-black">
        <div class="row items-center q-gutter-xs">
          <q-btn
            round
            outline
            color="white"
            icon="mdi-format-font-size-decrease"
            :aria-label="t('liveMass.fontSmaller')"
            data-testid="live-mass-font-smaller"
            @click="setFontScale(fontScale - 0.1)"
          />
          <q-btn
            round
            outline
            color="white"
            icon="mdi-format-font-size-increase"
            :aria-label="t('liveMass.fontBigger')"
            data-testid="live-mass-font-bigger"
            @click="setFontScale(fontScale + 0.1)"
          />
          <q-btn
            v-if="!autoScroll"
            unelevated
            color="primary"
            no-caps
            icon="mdi-arrow-down"
            :label="t('liveMass.autoScroll')"
            data-testid="live-mass-autoscroll"
            @click="resumeScroll"
          />
        </div>
        <div class="row items-center q-gutter-sm">
          <q-btn
            v-if="status === 'listening'"
            outline
            color="white"
            no-caps
            icon="mdi-pause"
            :label="t('liveMass.pause')"
            data-testid="live-mass-pause-btn"
            @click="pause"
          />
          <q-btn
            v-else-if="status === 'paused'"
            outline
            color="positive"
            no-caps
            icon="mdi-play"
            :label="t('liveMass.resume')"
            data-testid="live-mass-resume-btn"
            @click="resume"
          />
          <q-btn
            v-if="isSessionActive"
            outline
            color="negative"
            no-caps
            icon="mdi-stop"
            :label="t('liveMass.stop')"
            data-testid="live-mass-stop-btn"
            @click="stop"
          />
        </div>
      </div>
    </q-card>
    <q-btn
      flat
      no-caps
      icon="mdi-translate"
      class="full-width utd-live-toggle"
      :label="t('liveMass.documentTranslator')"
      :to="{ name: 'tlumacz' }"
      data-testid="live-mass-open-translator"
    />
  </div>
</template>

<style scoped>
.utd-live-toggle {
  min-height: 44px;
  min-width: 44px;
}
.utd-live-panel {
  border-radius: 16px;
}
.utd-live-subtitles {
  max-height: min(62vh, 560px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.utd-live-source {
  font-size: var(--fs-md);
  line-height: 1.4;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.utd-live-translation {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-weight: 500;
}
.utd-live-controls {
  position: sticky;
  bottom: 0;
  padding-bottom: calc(16px + env(safe-area-inset-bottom));
}
.utd-live-controls :deep(.q-btn) {
  min-height: 44px;
  min-width: 44px;
}
.utd-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
