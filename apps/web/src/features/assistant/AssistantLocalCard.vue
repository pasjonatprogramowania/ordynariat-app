<script setup lang="ts">
/**
 * Model lokalny przed pierwszym użyciem (ADR-0064 pkt 6): rozmiar pobrania, działanie w telefonie
 * bez wysyłania rozmowy, możliwa powolność; pobranie tylko na żądanie, z postępem.
 */
import { useI18n } from 'vue-i18n'
import { ESTIMATED_VERIFIER_SIZE_MB } from '@ordynariat/shared'
import { computed } from 'vue'
import ModelDownloadControls from '@/components/ModelDownloadControls.vue'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import type { LocalModelStatus } from './useLocalAssistantModel'

defineProps<{ status: LocalModelStatus; error: string }>()
const emit = defineEmits<{ download: [] }>()
const { t } = useI18n()
// Postęp i przyciski pobierania ze wspólnego store (ADR-0073).
const downloads = useModelDownloadsStore()
const downloadShown = computed(() =>
  ['downloading', 'paused', 'error'].includes(downloads.jobs.verifier.state),
)
</script>

<template>
  <q-card flat bordered>
    <q-card-section>
      <p class="text-subtitle1 q-mb-sm">{{ t('assistant.localTitle') }}</p>
      <p class="text-body2 q-mb-md" data-testid="assistant-local-notice">
        {{ t('assistant.localNotice', { mb: ESTIMATED_VERIFIER_SIZE_MB }) }}
      </p>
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
        v-else
        :disable="downloads.activeKind !== null"
        color="primary"
        no-caps
        unelevated
        class="full-width assistant-local__btn"
        :loading="status === 'checking'"
        :label="t('assistant.localDownload', { mb: ESTIMATED_VERIFIER_SIZE_MB })"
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
