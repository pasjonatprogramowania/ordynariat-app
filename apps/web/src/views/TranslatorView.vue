<script setup lang="ts">
/**
 * Tłumacz offline dokumentów i zdjęć (ADR-0059).
 *
 * Widok publiczny: działa bez logowania i bez sieci po pobraniu modeli.
 * Modele pobierane są wyłącznie po kliknięciu użytkownika — montaż widoku
 * sprawdza jedynie cache w workerze. Opcjonalny weryfikator (ADR-0061) ma osobną
 * kartę, osobne pobranie i przełącznik domyślnie wyłączony.
 */
import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { QSelect } from 'quasar'
import {
  DEFAULT_LOCAL_MT_MODEL,
  DEFAULT_LOCAL_OCR_MODEL,
  ESTIMATED_MODELS_SIZE_MB,
  ESTIMATED_VERIFIER_SIZE_MB,
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_LANGUAGES,
  localMtModel,
  localOcrModel,
  type AiExecutionProvider,
  type LocalMtModelKey,
  type LocalOcrModelKey,
  type TranslatorLangCode,
} from '@ordynariat/shared'
import { useClipboard } from '@ordynariat/ui'
import { useDeviceCapabilities } from '@/composables/useDeviceCapabilities'
import { useElapsedSeconds } from '@/composables/useElapsedSeconds'
import { useLocalTranslator } from '@/composables/useLocalTranslator'
import ModelDownloadControls from '@/components/ModelDownloadControls.vue'
import LiveConversationCard from '@/features/translator/LiveConversationCard.vue'
import { useModelDownloadsStore } from '@/stores/modelDownloads'

const { t } = useI18n()
const translator = useLocalTranslator()
const {
  status,
  modelsReady,
  activeStage,
  translateProgress,
  extractedText,
  translatedText,
  error,
  errorCode,
  ocrQuality,
  isBusy,
  checkModels,
  downloadModels,
  clearModels,
  translateFile,
  translatePlainText,
  resetResult,
  verifyEnabled,
  verifierReady,
  segments,
  verifyProgress,
  verifyError,
  setVerifyEnabled,
  downloadVerifier,
  clearVerifier,
} = translator
const providerPreference = translator.providerPreference ?? ref<AiExecutionProvider>('auto')
const activeProvider = translator.activeProvider ?? computed<'cloudflare' | 'local'>(() => 'local')
const cloudflareAvailable = translator.cloudflareAvailable ?? ref(false)
const cloudflareConsent = translator.cloudflareConsent ?? ref(false)
const fallbackNotice = translator.fallbackNotice ?? ref('')
const ocrModelKey = translator.ocrModelKey ?? ref<LocalOcrModelKey>(DEFAULT_LOCAL_OCR_MODEL)
const mtModelKey = translator.mtModelKey ?? ref<LocalMtModelKey>(DEFAULT_LOCAL_MT_MODEL)
const selectedOcrModel = translator.selectedOcrModel ?? computed(() => localOcrModel(ocrModelKey.value))
const selectedMtModel = translator.selectedMtModel ?? computed(() => localMtModel(mtModelKey.value))
const setOcrModelKey = translator.setOcrModelKey ?? ((next: LocalOcrModelKey) => (ocrModelKey.value = next))
const setMtModelKey = translator.setMtModelKey ?? ((next: LocalMtModelKey) => (mtModelKey.value = next))
const setProviderPreference =
  translator.setProviderPreference ?? ((pref: AiExecutionProvider) => (providerPreference.value = pref))

const { assess: assessTranslatorCompat } = useDeviceCapabilities()
const ocrModelOptions = computed(() => [
  { value: 'standard' as const, label: t('translator.ocrStandard') },
  { value: 'large' as const, label: t('translator.ocrLarge', { mb: localOcrModel('large').sizeMb }) },
  {
    value: 'largePlus' as const,
    label: t('translator.ocrLargePlus', { mb: localOcrModel('largePlus').sizeMb }),
  },
])
const mtModelOptions = computed(() => [
  { value: 'standard' as const, label: t('translator.mtStandard') },
  { value: 'large' as const, label: t('translator.mtLarge', { mb: localMtModel('large').sizeMb }) },
  {
    value: 'largePlus' as const,
    label: t('translator.mtLargePlus', { mb: localMtModel('largePlus').sizeMb }),
  },
])
const estimatedDownloadSizeMb = computed(() =>
  ocrModelKey.value === 'standard' && mtModelKey.value === 'standard'
    ? ESTIMATED_MODELS_SIZE_MB
    : selectedOcrModel.value.sizeMb + selectedMtModel.value.sizeMb,
)
const activeOcrRepo = computed(() =>
  ocrModelKey.value === 'standard' ? OCR_MODEL_ID : selectedOcrModel.value.repo,
)
const activeMtRepo = computed(() =>
  mtModelKey.value === 'standard' ? TRANSLATION_MODEL_ID : selectedMtModel.value.repo,
)
const translatorPeakRamMb = computed(() =>
  Math.max(selectedOcrModel.value.estimatedRamMb, selectedMtModel.value.estimatedRamMb),
)
const translatorCompatibility = computed(() => {
  const ocrCompat = assessTranslatorCompat(selectedOcrModel.value)
  const mtCompat = assessTranslatorCompat(selectedMtModel.value)
  if (ocrCompat.level === 'warning' || mtCompat.level === 'warning') return 'warning'
  if (ocrCompat.level === 'caution' || mtCompat.level === 'caution') return 'caution'
  return 'ok'
})
const translatorSpecSummary = computed(() => {
  const recBackend =
    selectedOcrModel.value.recommendedBackend === 'webgpu' ||
    selectedMtModel.value.recommendedBackend === 'webgpu'
      ? 'WebGPU'
      : 'WASM'
  const licenses = [...new Set([selectedOcrModel.value.license, selectedMtModel.value.license])].join(' / ')
  return t('translator.modelSpecSummary', {
    ram: (translatorPeakRamMb.value / 1000).toFixed(1).replace('.', ','),
    backend: recBackend,
    license: licenses,
  })
})
const acceptCloudflareConsent = translator.acceptCloudflareConsent ?? (() => (cloudflareConsent.value = true))
const revokeCloudflareConsent =
  translator.revokeCloudflareConsent ?? (() => (cloudflareConsent.value = false))

const onConsentToggle = (val: boolean): void => {
  if (val) acceptCloudflareConsent()
  else revokeCloudflareConsent()
}

// Pobieranie modeli żyje w store i trwa po zmianie zakładki (ADR-0073).
const downloads = useModelDownloadsStore()
const downloadShown = (kind: 'translator' | 'verifier'): boolean =>
  ['downloading', 'paused', 'error'].includes(downloads.jobs[kind].state)

const sourceLang = ref<TranslatorLangCode>('fr')
const targetLang = ref<TranslatorLangCode>('pl')
const selectedFile = ref<File | null>(null)
const manualText = ref('')
const previewUrl = ref('')
const confirmClear = ref(false)
const confirmClearVerifier = ref(false)

const workActive = computed(
  () => status.value === 'ocr' || status.value === 'translating' || status.value === 'verifying',
)
const elapsed = useElapsedSeconds(() => workActive.value)

const stageStatusLabel = computed(() => {
  const stage =
    activeStage?.value ??
    (status.value === 'ocr' ? 'ocr' : status.value === 'verifying' ? 'verifying' : 'translating')
  if (stage === 'loading-ocr') return t('translator.stageLoadingOcr')
  if (stage === 'ocr') return t('translator.stageOcr')
  if (stage === 'loading-mt') return t('translator.stageLoadingMt')
  if (stage === 'loading-verifier') return t('translator.stageLoadingVerifier')
  if (stage === 'verifying') {
    return verifyProgress.value.total > 0
      ? t('translator.verifyProgress', {
          current: verifyProgress.value.current,
          total: verifyProgress.value.total,
        })
      : t('translator.verifyStarting')
  }
  return translateProgress.value.total > 0
    ? t('translator.stageTranslatingProgress', {
        current: translateProgress.value.current,
        total: translateProgress.value.total,
      })
    : t('translator.stageTranslating')
})

const stageStatusEta = computed(() => {
  const stage =
    activeStage?.value ??
    (status.value === 'ocr' ? 'ocr' : status.value === 'verifying' ? 'verifying' : 'translating')
  if (stage === 'loading-ocr') return t('translator.etaLoadingOcr')
  if (stage === 'ocr') return t('translator.etaOcr')
  if (stage === 'loading-mt') return t('translator.etaLoadingMt')
  if (stage === 'loading-verifier') return t('translator.etaLoadingVerifier')
  if (stage === 'verifying') return t('translator.etaVerifying')
  return t('translator.etaTranslating')
})

// „Brak problemów” tylko gdy każdy fragment jest ok; niesprawdzone (błąd modelu, nieczytelna odpowiedź)
// pokazujemy wprost, żeby nie udawać, że przekład został sprawdzony (review r1).
const verifySummaryText = computed(() => {
  const unchecked = segments.value.filter((segment) => segment.status === 'unchecked').length
  const parts: string[] = []
  if (flaggedSegments.value.length > 0) {
    parts.push(t('translator.verifySummary', { count: flaggedSegments.value.length }))
  }
  if (unchecked > 0) {
    parts.push(t('translator.verifyUnchecked', { count: unchecked, total: segments.value.length }))
  }
  return parts.length > 0 ? parts.join(' ') : t('translator.verifySummaryOk')
})

// Wątpliwe fragmenty z kluczem z pozycji i treści (ten sam tekst może wystąpić dwa razy).
const flaggedSegments = computed(() =>
  segments.value.flatMap((segment, position) =>
    segment.status === 'suspect' ? [{ ...segment, key: `${position}:${segment.source}` }] : [],
  ),
)

interface LanguageOption {
  label: string
  value: TranslatorLangCode
}

// Polskie nazwy 80 języków z ICU przeglądarki (bez 80 kluczy i18n), alfabetycznie.
const polishNames = new Intl.DisplayNames(['pl'], { type: 'language' })
const languageOptions: LanguageOption[] = TRANSLATOR_LANGUAGES.map((code) => {
  const name = polishNames.of(code) ?? code
  return { label: name.charAt(0).toUpperCase() + name.slice(1), value: code }
}).sort((a, b) => a.label.localeCompare(b.label, 'pl'))

const sourceOptions = ref<LanguageOption[]>(languageOptions)
const targetOptions = ref<LanguageOption[]>(languageOptions)

/** Wyszukiwanie w liście języków (QSelect `@filter`), osobno dla każdego pola. */
const languageFilter =
  (options: Ref<LanguageOption[]>) =>
  (needle: string, update: (apply: () => void, after?: (select: QSelect) => void) => void): void => {
    const query = needle.trim().toLocaleLowerCase('pl')
    update(
      () => {
        options.value = query
          ? languageOptions.filter((option) => option.label.toLocaleLowerCase('pl').includes(query))
          : languageOptions
      },
      // Podświetl pierwszy wynik, żeby Enter go wybrał (wzorzec z dokumentacji QSelect).
      (select) => {
        if (query && (select.options?.length ?? 0) > 0) {
          select.setOptionIndex(-1)
          select.moveOptionSelection(1, true)
        }
      },
    )
  }
const filterSource = languageFilter(sourceOptions)
const filterTarget = languageFilter(targetOptions)

const canRun = computed(
  () =>
    (activeProvider.value === 'cloudflare' ? cloudflareConsent.value : modelsReady.value) &&
    !isBusy.value &&
    (selectedFile.value !== null || manualText.value.trim().length > 0),
)

const runButtonLabel = computed(() =>
  selectedFile.value ? t('translator.runFile') : t('translator.runText'),
)

const releasePreview = (): void => {
  if (!previewUrl.value) return
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
}

watch(selectedFile, (file) => {
  releasePreview()
  if (file && file.type.startsWith('image/') && typeof URL.createObjectURL === 'function') {
    previewUrl.value = URL.createObjectURL(file)
  }
})

onMounted(() => checkModels())
onUnmounted(releasePreview)

const swapLanguages = (): void => {
  const previous = sourceLang.value
  sourceLang.value = targetLang.value
  targetLang.value = previous
}

const runTranslation = async (): Promise<void> => {
  if (!canRun.value) return
  if (selectedFile.value) {
    await translateFile(selectedFile.value, sourceLang.value, targetLang.value)
    return
  }
  translatePlainText(manualText.value, sourceLang.value, targetLang.value)
}

/** Niewyraźny OCR: rozpoznany tekst trafia do pola ręcznego, żeby pielgrzym poprawił go przed tłumaczeniem. */
const editRecognizedText = (): void => {
  manualText.value = extractedText.value
  selectedFile.value = null
  // Baner i przycisk znikają, więc drugi klik nie nadpisze poprawek pielgrzyma.
  resetResult()
}

const confirmClearModels = (): void => {
  confirmClear.value = false
  clearModels()
}

const confirmClearVerifierModel = (): void => {
  confirmClearVerifier.value = false
  clearVerifier()
}

const { copy: copyToClipboard } = useClipboard()

const copyResult = async (): Promise<void> => {
  await copyToClipboard(translatedText.value, {
    successMessage: t('translator.copied'),
    failureMessage: t('translator.copyFailed'),
  })
}
</script>

<template>
  <div class="q-layout-padding">
    <q-banner class="bg-primary text-white q-mb-md" data-testid="translator-live-mass-link">
      <div class="row items-center justify-between q-gutter-sm">
        <span>{{ t('liveMass.title') }}</span>
        <q-btn
          flat
          no-caps
          color="white"
          icon="mdi-church"
          :label="t('liveMass.start')"
          :to="{ name: 'msza' }"
        />
      </div>
    </q-banner>

    <LiveConversationCard />

    <q-card bordered flat class="q-mb-md" data-testid="translator-provider-card">
      <q-card-section>
        <div class="row items-center justify-between q-gutter-sm q-mb-sm">
          <div class="text-subtitle1 text-weight-medium">{{ t('translator.providerTitle') }}</div>
          <q-chip
            :color="activeProvider === 'cloudflare' ? 'primary' : 'grey-7'"
            text-color="white"
            :icon="activeProvider === 'cloudflare' ? 'mdi-cloud-outline' : 'mdi-phone'"
            data-testid="translator-provider-badge"
          >
            {{ activeProvider === 'cloudflare' ? t('liveMass.badgeCloud') : t('liveMass.badgeLocal') }}
          </q-chip>
        </div>

        <div class="row q-gutter-sm q-mb-sm">
          <q-btn
            :outline="providerPreference !== 'auto'"
            :unelevated="providerPreference === 'auto'"
            color="primary"
            no-caps
            class="utd-translator-action"
            :disable="isBusy"
            :label="t('liveMass.providerAuto')"
            data-testid="translator-provider-auto"
            @click="setProviderPreference('auto')"
          />
          <q-btn
            :outline="providerPreference !== 'local'"
            :unelevated="providerPreference === 'local'"
            color="primary"
            no-caps
            class="utd-translator-action"
            :disable="isBusy"
            :label="t('liveMass.providerLocal')"
            data-testid="translator-provider-local"
            @click="setProviderPreference('local')"
          />
        </div>

        <p v-if="!cloudflareAvailable" class="text-caption q-mb-none" data-testid="translator-provider-hint">
          {{ t('translator.providerLocalHint') }}
        </p>

        <div v-if="activeProvider === 'cloudflare'" class="q-mt-sm">
          <p class="text-body2 q-mb-xs" data-testid="translator-cf-zdr-notice">
            {{ t('translator.cloudflareNotice') }}
          </p>
          <q-checkbox
            :model-value="cloudflareConsent"
            class="utd-translator-action"
            :label="t('translator.cloudflareConsentLabel')"
            data-testid="translator-cf-consent-checkbox"
            @update:model-value="onConsentToggle"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-banner
      v-if="fallbackNotice"
      class="bg-warning text-dark q-mb-md"
      role="status"
      data-testid="translator-fallback-banner"
    >
      {{ fallbackNotice }}
    </q-banner>

    <q-card bordered flat class="q-mb-md" data-testid="translator-models-card">
      <q-card-section>
        <div class="row items-center justify-between q-gutter-sm">
          <div class="text-h6">{{ t('translator.modelsTitle') }}</div>
          <q-chip
            :color="modelsReady ? 'positive' : 'grey-7'"
            text-color="white"
            data-testid="translator-models-status"
          >
            {{ modelsReady ? t('translator.statusReady') : t('translator.statusNotDownloaded') }}
          </q-chip>
        </div>
        <p class="text-body2 q-mt-sm q-mb-none">
          {{ t('translator.modelsHint', { size: estimatedDownloadSizeMb }) }}
        </p>
        <p class="text-caption q-mt-sm q-mb-none">
          {{ t('translator.modelsList', { ocr: activeOcrRepo, mt: activeMtRepo }) }}
        </p>
        <p class="text-caption q-mt-xs q-mb-none" data-testid="translator-model-spec">
          {{ translatorSpecSummary }}
        </p>

        <div class="row q-col-gutter-sm q-mt-sm">
          <div class="col-12 col-sm-6">
            <q-select
              :model-value="ocrModelKey"
              outlined
              emit-value
              map-options
              :options="ocrModelOptions"
              :label="t('translator.ocrModelLabel')"
              :disable="isBusy"
              data-testid="translator-ocr-model-select"
              @update:model-value="(val: LocalOcrModelKey) => setOcrModelKey(val)"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-select
              :model-value="mtModelKey"
              outlined
              emit-value
              map-options
              :options="mtModelOptions"
              :label="t('translator.mtModelLabel')"
              :disable="isBusy"
              data-testid="translator-mt-model-select"
              @update:model-value="(val: LocalMtModelKey) => setMtModelKey(val)"
            />
          </div>
        </div>

        <q-banner
          v-if="translatorCompatibility !== 'ok'"
          dense
          rounded
          class="bg-warning text-dark q-mt-sm"
          role="status"
          data-testid="translator-model-warning"
        >
          {{
            t('translator.modelCompatibilityWarning', {
              ram: (translatorPeakRamMb / 1000).toFixed(1).replace('.', ','),
              backend:
                selectedOcrModel.recommendedBackend === 'webgpu' ||
                selectedMtModel.recommendedBackend === 'webgpu'
                  ? 'WebGPU'
                  : 'WASM',
            })
          }}
        </q-banner>

        <ModelDownloadControls
          kind="translator"
          :stage-label="
            downloads.jobs.translator.stage === 'ocr' ? t('translator.stageOcr') : t('translator.stageMt')
          "
        />
      </q-card-section>

      <q-card-actions class="q-px-md q-pb-md q-gutter-sm">
        <q-btn
          v-if="!modelsReady && !downloadShown('translator')"
          color="primary"
          no-caps
          icon="mdi-download"
          :label="t('translator.downloadModels')"
          :disable="isBusy || downloads.activeKind !== null"
          data-testid="translator-download-btn"
          @click="downloadModels"
        />
        <q-btn
          v-else-if="modelsReady"
          outline
          color="negative"
          no-caps
          icon="mdi-delete-outline"
          :label="t('translator.clearModels')"
          :disable="isBusy"
          data-testid="translator-clear-btn"
          @click="confirmClear = true"
        />
      </q-card-actions>

      <q-dialog v-model="confirmClear">
        <q-card>
          <q-card-section>
            <div class="text-h6">{{ t('translator.clearConfirmTitle') }}</div>
            <p class="text-body2 q-mt-sm q-mb-none">{{ t('translator.clearConfirmBody') }}</p>
          </q-card-section>
          <q-card-actions align="right" class="q-px-md q-pb-md q-gutter-sm">
            <q-btn flat no-caps :label="t('common.cancel')" @click="confirmClear = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('translator.clearModels')"
              data-testid="translator-clear-confirm"
              @click="confirmClearModels"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </q-card>

    <q-card v-if="modelsReady" bordered flat class="q-mb-md" data-testid="translator-verifier-card">
      <q-card-section>
        <div class="text-h6">{{ t('translator.verifierTitle') }}</div>
        <p class="text-body2 q-mt-sm q-mb-none">
          {{ t('translator.verifierHint', { size: ESTIMATED_VERIFIER_SIZE_MB }) }}
        </p>
        <q-toggle
          class="utd-translator-toggle q-mt-sm"
          :model-value="verifyEnabled"
          :disable="!verifierReady || isBusy"
          :label="t('translator.verifyToggle')"
          data-testid="translator-verify-toggle"
          @update:model-value="setVerifyEnabled"
        />
        <ModelDownloadControls kind="verifier" :stage-label="t('translator.stageVerifier')" />
      </q-card-section>

      <q-card-actions class="q-px-md q-pb-md">
        <q-btn
          v-if="!verifierReady && !downloadShown('verifier')"
          outline
          color="primary"
          no-caps
          icon="mdi-download"
          :label="t('translator.downloadVerifier', { size: ESTIMATED_VERIFIER_SIZE_MB })"
          :disable="isBusy || downloads.activeKind !== null"
          data-testid="translator-verifier-download-btn"
          @click="downloadVerifier"
        />
        <q-btn
          v-else-if="verifierReady"
          outline
          color="negative"
          no-caps
          icon="mdi-delete-outline"
          :label="t('translator.clearVerifier')"
          :disable="isBusy"
          data-testid="translator-verifier-clear-btn"
          @click="confirmClearVerifier = true"
        />
      </q-card-actions>

      <q-dialog v-model="confirmClearVerifier">
        <q-card>
          <q-card-section>
            <div class="text-h6">{{ t('translator.clearVerifierConfirmTitle') }}</div>
            <p class="text-body2 q-mt-sm q-mb-none">{{ t('translator.clearVerifierConfirmBody') }}</p>
          </q-card-section>
          <q-card-actions align="right" class="q-px-md q-pb-md q-gutter-sm">
            <q-btn flat no-caps :label="t('common.cancel')" @click="confirmClearVerifier = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('translator.clearVerifier')"
              data-testid="translator-verifier-clear-confirm"
              @click="confirmClearVerifierModel"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </q-card>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert" data-testid="translator-error">
      {{ error }}
      <template
        v-if="(errorCode === 'OCR_UNCLEAR' && extractedText) || (errorCode === 'RUNTIME_ERROR' && canRun)"
        #action
      >
        <q-btn
          v-if="errorCode === 'OCR_UNCLEAR' && extractedText"
          flat
          no-caps
          class="utd-translator-action"
          :label="t('translator.ocrEdit')"
          data-testid="translator-ocr-edit-btn"
          @click="editRecognizedText"
        />
        <q-btn
          v-else
          flat
          no-caps
          class="utd-translator-action"
          :label="t('translator.retry')"
          data-testid="translator-retry-btn"
          @click="runTranslation"
        />
      </template>
    </q-banner>

    <q-banner
      v-else-if="ocrQuality === 'poor'"
      class="bg-warning text-dark q-mb-md"
      role="status"
      data-testid="translator-ocr-warning"
    >
      {{ t('translator.ocrPoor') }}
      <template v-if="!verifyEnabled"> {{ t('translator.ocrPoorVerifyHint') }}</template>
      <template #action>
        <q-btn
          flat
          no-caps
          class="utd-translator-action"
          :label="t('translator.ocrEdit')"
          data-testid="translator-ocr-edit-btn"
          @click="editRecognizedText"
        />
      </template>
    </q-banner>

    <q-card bordered flat class="q-mb-md">
      <q-card-section>
        <div class="row q-col-gutter-sm items-center">
          <div class="col-12 col-sm-5">
            <q-select
              v-model="sourceLang"
              outlined
              emit-value
              map-options
              use-input
              fill-input
              hide-selected
              input-debounce="0"
              :options="sourceOptions"
              :label="t('translator.sourceLang')"
              data-testid="translator-source-lang"
              @filter="filterSource"
            />
          </div>
          <div class="col-12 col-sm-2 flex flex-center">
            <q-btn
              flat
              round
              icon="mdi-swap-horizontal"
              :aria-label="t('translator.swapLanguages')"
              data-testid="translator-swap-btn"
              @click="swapLanguages"
            />
          </div>
          <div class="col-12 col-sm-5">
            <q-select
              v-model="targetLang"
              outlined
              emit-value
              map-options
              use-input
              fill-input
              hide-selected
              input-debounce="0"
              :options="targetOptions"
              :label="t('translator.targetLang')"
              data-testid="translator-target-lang"
              @filter="filterTarget"
            />
          </div>
        </div>

        <q-file
          v-model="selectedFile"
          outlined
          clearable
          class="q-mt-md"
          accept="image/*,.pdf,.txt,.md"
          :label="t('translator.fileLabel')"
          :hint="t('translator.fileHint')"
          data-testid="translator-file-input"
        >
          <template #prepend>
            <q-icon name="mdi-file-image-outline" />
          </template>
        </q-file>

        <div v-if="previewUrl" class="q-mt-md">
          <img
            :src="previewUrl"
            :alt="t('translator.imagePreviewAlt')"
            class="utd-translator-preview"
            data-testid="translator-image-preview"
          />
        </div>

        <q-input
          v-model="manualText"
          outlined
          type="textarea"
          autogrow
          class="q-mt-md"
          :label="t('translator.textInputLabel')"
          :placeholder="t('translator.textInputPlaceholder')"
          data-testid="translator-text-input"
        />

        <q-btn
          color="primary"
          no-caps
          class="full-width q-mt-md"
          icon="mdi-translate"
          :label="runButtonLabel"
          :loading="status === 'ocr' || status === 'translating' || status === 'verifying'"
          :disable="!canRun"
          data-testid="translator-run-btn"
          @click="runTranslation"
        />

        <p v-if="activeProvider === 'local' && !modelsReady" class="text-caption q-mt-sm q-mb-none">
          {{ t('translator.downloadFirstHint') }}
        </p>

        <div
          v-if="status === 'ocr' || status === 'translating'"
          class="q-mt-md"
          data-testid="translator-stage-status"
        >
          <div class="row items-center no-wrap q-gutter-sm q-mb-xs">
            <q-spinner color="primary" size="18px" aria-hidden="true" />
            <span class="text-body2" role="status" aria-live="polite">{{ stageStatusLabel }}</span>
          </div>
          <p class="text-caption q-mt-none q-mb-xs">
            {{ stageStatusEta }} · {{ t('translator.elapsed', { seconds: elapsed }) }}
          </p>
          <q-linear-progress
            size="8px"
            rounded
            color="primary"
            :indeterminate="status === 'ocr' || translateProgress.total === 0"
            :value="translateProgress.total > 0 ? translateProgress.current / translateProgress.total : 0"
            data-testid="translator-work-progress"
          />
        </div>
      </q-card-section>
    </q-card>

    <q-card v-if="extractedText || translatedText" bordered flat data-testid="translator-results-card">
      <q-card-section v-if="translatedText">
        <div class="text-h6">{{ t('translator.resultTitle') }}</div>
        <p class="utd-translator-text text-body1 q-mt-sm q-mb-none" data-testid="translator-output">
          {{ translatedText }}
        </p>
        <q-btn
          outline
          color="primary"
          no-caps
          class="q-mt-md"
          icon="mdi-content-copy"
          :label="t('translator.copyResult')"
          data-testid="translator-copy-btn"
          @click="copyResult"
        />
      </q-card-section>

      <q-card-section
        v-if="status === 'verifying' || segments.length > 0 || verifyError"
        data-testid="translator-verify-section"
      >
        <div v-if="status === 'verifying'" data-testid="translator-verify-progress">
          <q-linear-progress
            size="8px"
            rounded
            color="primary"
            :indeterminate="verifyProgress.total === 0"
            :value="verifyProgress.total > 0 ? verifyProgress.current / verifyProgress.total : 0"
          />
          <p class="text-caption q-mt-sm q-mb-none">
            <span role="status" aria-live="polite">{{ stageStatusLabel }}</span> · {{ stageStatusEta }} ·
            {{ t('translator.elapsed', { seconds: elapsed }) }}
          </p>
        </div>

        <q-banner
          v-if="verifyError"
          class="bg-warning text-dark q-mt-sm"
          role="status"
          data-testid="translator-verify-error"
        >
          {{ verifyError }}
        </q-banner>

        <template v-if="segments.length > 0">
          <p class="text-body2 q-mb-sm" data-testid="translator-verify-summary">
            {{ verifySummaryText }}
          </p>
          <q-card
            v-for="segment in flaggedSegments"
            :key="segment.key"
            bordered
            flat
            class="q-mb-sm"
            data-testid="translator-verify-flag"
          >
            <q-card-section>
              <div class="row items-center no-wrap q-gutter-sm">
                <q-icon name="mdi-alert-circle-outline" color="warning" size="24px" aria-hidden="true" />
                <div class="text-subtitle1">{{ t('translator.verifyFlagTitle') }}</div>
              </div>
              <div class="text-caption q-mt-sm">{{ t('translator.verifySource') }}</div>
              <p class="utd-translator-text text-body2 q-ma-none">{{ segment.source }}</p>
              <div class="text-caption q-mt-sm">{{ t('translator.verifyTranslation') }}</div>
              <p class="utd-translator-text text-body2 q-ma-none">{{ segment.translation }}</p>
              <template v-if="segment.suggestion">
                <div class="text-caption q-mt-sm">{{ t('translator.verifySuggestion') }}</div>
                <p
                  class="utd-translator-text text-body1 q-ma-none"
                  data-testid="translator-verify-suggestion"
                >
                  {{ segment.suggestion }}
                </p>
              </template>
              <p v-else class="text-caption q-mt-sm q-mb-none">{{ t('translator.verifyNoSuggestion') }}</p>
            </q-card-section>
          </q-card>
        </template>
      </q-card-section>

      <q-separator v-if="extractedText && translatedText" />

      <q-expansion-item
        v-if="extractedText"
        :label="t('translator.ocrTitle')"
        default-opened
        icon="mdi-text-recognition"
        data-testid="translator-ocr-section"
      >
        <div class="q-pa-md">
          <p class="utd-translator-text text-body2 q-ma-none" data-testid="translator-ocr-output">
            {{ extractedText }}
          </p>
        </div>
      </q-expansion-item>
    </q-card>
  </div>
</template>

<style scoped>
.utd-translator-preview {
  display: block;
  max-width: min(100%, 420px);
  max-height: 260px;
  border-radius: 12px;
  object-fit: contain;
}
.utd-translator-toggle,
.utd-translator-action {
  min-height: 44px;
}
.utd-translator-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
