<script setup lang="ts">
/**
 * Tłumacz offline dokumentów i zdjęć (ADR-0059).
 *
 * Widok publiczny: działa bez logowania i bez sieci po pobraniu modeli.
 * Modele pobierane są wyłącznie po kliknięciu użytkownika — montaż widoku
 * sprawdza jedynie cache w workerze.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ESTIMATED_MODELS_SIZE_MB,
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_LANGUAGES,
  type TranslatorLangCode,
} from '@ordynariat/shared'
import { notifyLater } from '@/app/notifyLater'
import { useLocalTranslator } from '@/composables/useLocalTranslator'

const { t } = useI18n()
const {
  status,
  modelsReady,
  downloadStage,
  downloadFile,
  downloadProgress,
  translateProgress,
  extractedText,
  translatedText,
  error,
  isBusy,
  checkModels,
  downloadModels,
  clearModels,
  translateFile,
  translatePlainText,
} = useLocalTranslator()

const sourceLang = ref<TranslatorLangCode>('fr')
const targetLang = ref<TranslatorLangCode>('pl')
const selectedFile = ref<File | null>(null)
const manualText = ref('')
const previewUrl = ref('')
const confirmClear = ref(false)

const languageOptions = computed(() =>
  TRANSLATOR_LANGUAGES.map((code) => ({
    label: t(`translator.lang.${code}`),
    value: code,
  })),
)

const canRun = computed(
  () =>
    modelsReady.value && !isBusy.value && (selectedFile.value !== null || manualText.value.trim().length > 0),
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

const confirmClearModels = (): void => {
  confirmClear.value = false
  clearModels()
}

const copyResult = async (): Promise<void> => {
  try {
    await navigator.clipboard.writeText(translatedText.value)
    notifyLater({ type: 'positive', message: t('translator.copied') })
  } catch {
    notifyLater({ type: 'warning', message: t('translator.copyFailed') })
  }
}
</script>

<template>
  <div class="q-layout-padding">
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
          {{ t('translator.modelsHint', { size: ESTIMATED_MODELS_SIZE_MB }) }}
        </p>
        <p class="text-caption q-mt-sm q-mb-none">
          {{ t('translator.modelsList', { ocr: OCR_MODEL_ID, mt: TRANSLATION_MODEL_ID }) }}
        </p>

        <div v-if="status === 'downloading'" class="q-mt-sm">
          <q-linear-progress
            size="10px"
            rounded
            color="primary"
            :value="downloadProgress / 100"
            class="q-mt-sm"
            data-testid="translator-download-progress"
          />
          <p class="text-caption q-mt-sm q-mb-none">
            {{ downloadStage === 'ocr' ? t('translator.stageOcr') : t('translator.stageMt') }}
            <span v-if="downloadFile"> · {{ downloadFile }}</span>
            · {{ downloadProgress }}%
          </p>
        </div>
      </q-card-section>

      <q-card-actions class="q-px-md q-pb-md q-gutter-sm">
        <q-btn
          v-if="!modelsReady"
          color="primary"
          no-caps
          icon="mdi-download"
          :label="t('translator.downloadModels')"
          :loading="status === 'downloading'"
          :disable="isBusy"
          data-testid="translator-download-btn"
          @click="downloadModels"
        />
        <q-btn
          v-else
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

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert" data-testid="translator-error">
      {{ error }}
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
              :options="languageOptions"
              :label="t('translator.sourceLang')"
              data-testid="translator-source-lang"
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
              :options="languageOptions"
              :label="t('translator.targetLang')"
              data-testid="translator-target-lang"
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
          :loading="status === 'ocr' || status === 'translating'"
          :disable="!canRun"
          data-testid="translator-run-btn"
          @click="runTranslation"
        />

        <p v-if="!modelsReady" class="text-caption q-mt-sm q-mb-none">
          {{ t('translator.downloadFirstHint') }}
        </p>

        <q-linear-progress
          v-if="status === 'ocr' || status === 'translating'"
          class="q-mt-md"
          size="8px"
          rounded
          color="primary"
          :indeterminate="status === 'ocr' || translateProgress.total === 0"
          :value="translateProgress.total > 0 ? translateProgress.current / translateProgress.total : 0"
          data-testid="translator-work-progress"
        />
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
.utd-translator-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
