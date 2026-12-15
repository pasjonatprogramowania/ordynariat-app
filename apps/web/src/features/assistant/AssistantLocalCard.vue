<script setup lang="ts">
/**
 * Model lokalny przed pierwszym użyciem (ADR-0064 pkt 6, ADR-0083): rozmiar pobrania, szacowany RAM,
 * zalecany backend (WebGPU / WASM), licencja i ostrzeżenie o wydajności; pobranie na żądanie.
 */
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'
import { assistantLocalModel, isLocalModelSupported, type AssistantLocalModelKey } from '@ordynariat/shared'
import ModelDownloadControls from '@/components/ModelDownloadControls.vue'
import { useDeviceCapabilities } from '@/composables/useDeviceCapabilities'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import type { LocalModelStatus } from './useLocalAssistantModel'

const props = defineProps<{
  status: LocalModelStatus
  error: string
  sizeMb: number
  modelKey?: AssistantLocalModelKey
}>()
const emit = defineEmits<{ download: [] }>()
const { t } = useI18n()
// Postęp i przyciski pobierania ze wspólnego store (ADR-0073).
const downloads = useModelDownloadsStore()
const { assess, capabilities } = useDeviceCapabilities()
const downloadShown = computed(() =>
  ['downloading', 'paused', 'error'].includes(downloads.jobs.verifier.state),
)
const spec = computed(() => assistantLocalModel(props.modelKey ?? 'standard'))
const compatibility = computed(() => assess(spec.value))
// Model, którego urządzenie nie uruchomi (#460), nie jest pobierany: pokazujemy powód zamiast przycisku.
const supported = computed(() => isLocalModelSupported(spec.value, capabilities.value))
// Za mało pamięci (#462): osobny, wyraźny komunikat z rozmiarem, pamięcią i czasem zamiast ogólnej uwagi.
const lowMemory = computed(() => compatibility.value.reasons.includes('low-memory'))
const backendLabel = computed(() => (spec.value.recommendedBackend === 'webgpu' ? 'WebGPU' : 'WASM'))
const estimatedRamGb = computed(() => (spec.value.estimatedRamMb / 1000).toFixed(1).replace('.', ','))
</script>

<template>
  <q-card flat bordered>
    <q-card-section>
      <p class="text-subtitle1 q-mb-sm">{{ t('assistant.localTitle') }}</p>
      <p class="text-body2 q-mb-md" data-testid="assistant-local-notice">
        {{ t('assistant.localNotice') }}
      </p>
      <p class="text-caption q-mb-md" data-testid="assistant-local-spec">
        {{
          t('translator.modelSpecSummary', {
            ram: estimatedRamGb,
            backend: backendLabel,
            license: spec.license,
          })
        }}
      </p>
      <q-banner
        v-if="lowMemory"
        rounded
        role="alert"
        class="bg-warning text-dark q-mb-md"
        data-testid="assistant-local-low-memory"
      >
        {{ t('assistant.localLowMemoryWarning', { mb: spec.sizeMb, ram: estimatedRamGb }) }}
      </q-banner>
      <q-banner
        v-else-if="compatibility.level !== 'ok'"
        dense
        rounded
        class="bg-warning text-dark q-mb-md"
        role="status"
        data-testid="assistant-model-warning"
      >
        {{
          t('assistant.localCompatibilityWarning', {
            ram: estimatedRamGb,
            backend: backendLabel,
            license: spec.license,
          })
        }}
      </q-banner>
      <q-banner
        v-if="!supported"
        role="alert"
        class="bg-warning text-dark q-mb-md"
        data-testid="assistant-local-unsupported"
      >
        {{ t('assistant.localNeedsWebGpuF16') }}
      </q-banner>
      <p v-if="status === 'checking'" class="text-body2 q-mb-md" data-testid="assistant-local-checking">
        {{ t('assistant.localChecking') }}
      </p>
      <q-banner
        v-if="status === 'error' && !downloadShown"
        role="alert"
        class="bg-negative text-white q-mb-md"
        data-testid="assistant-local-error"
      >
        {{ t('assistant.localError', { reason: error }) }}
      </q-banner>
      <div v-if="downloadShown" data-testid="assistant-local-progress">
        <ModelDownloadControls kind="verifier" :stage-label="t('assistant.localStage')" />
      </div>
      <q-btn
        v-else-if="supported"
        :disable="downloads.activeKind !== null"
        color="primary"
        no-caps
        unelevated
        class="full-width assistant-local__btn"
        :loading="status === 'checking'"
        :label="t('assistant.localDownload', { mb: sizeMb })"
        data-testid="assistant-local-download"
        @click="emit('download')"
      />
    </q-card-section>
  </q-card>
</template>

<style scoped>
.assistant-local__btn {
  min-height: 44px;
}
</style>
