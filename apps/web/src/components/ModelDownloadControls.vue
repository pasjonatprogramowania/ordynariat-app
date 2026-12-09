<script setup lang="ts">
/**
 * Postęp pobierania modelu offline z przyciskami Zatrzymaj / Wznów / Przerwij (ADR-0073).
 * Stan czyta ze store, więc po zmianie widoku pokazuje bieżący postęp.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ModelDownloadKind } from '@ordynariat/shared'
import { useModelDownloadsStore } from '@/stores/modelDownloads'

const props = defineProps<{
  kind: ModelDownloadKind
  /** Opis bieżącego etapu, np. „Pobieranie rozpoznawania mowy”. */
  stageLabel: string
}>()

const { t } = useI18n()
const store = useModelDownloadsStore()
const job = computed(() => store.jobs[props.kind])
const visible = computed(() => ['downloading', 'paused', 'error'].includes(job.value.state))
const confirmCancel = ref(false)

const cancel = (): void => {
  confirmCancel.value = false
  store.cancel(props.kind)
}
</script>

<template>
  <div v-if="visible" class="q-mt-sm" :data-testid="`model-download-${kind}`" :data-state="job.state">
    <q-linear-progress
      size="10px"
      rounded
      color="primary"
      :value="job.progress / 100"
      :data-testid="`model-download-${kind}-progress`"
    />
    <p class="text-caption q-mt-sm q-mb-none" role="status">
      <template v-if="job.state === 'downloading'">
        {{ stageLabel }}<span v-if="job.file"> · {{ job.file }}</span> · {{ job.progress }}%
      </template>
      <template v-else-if="job.state === 'paused'">
        {{ t('modelDownload.paused', { progress: job.progress }) }}
      </template>
      <template v-else-if="job.errorCode === 'offline'">{{ t('modelDownload.offline') }}</template>
      <template v-else>{{ t('modelDownload.failed', { message: job.error }) }}</template>
    </p>
    <div class="row q-gutter-sm q-mt-xs">
      <q-btn
        v-if="job.state === 'downloading'"
        outline
        color="primary"
        no-caps
        icon="mdi-pause"
        class="utd-touch"
        :label="t('modelDownload.pause')"
        data-testid="model-download-pause"
        @click="store.pause()"
      />
      <q-btn
        v-else
        color="primary"
        no-caps
        icon="mdi-play"
        class="utd-touch"
        :label="t('modelDownload.resume')"
        :disable="store.activeKind !== null"
        data-testid="model-download-resume"
        @click="store.resume(kind)"
      />
      <q-btn
        flat
        color="negative"
        no-caps
        icon="mdi-close"
        class="utd-touch"
        :label="t('modelDownload.cancel')"
        :disable="store.activeKind !== null && store.activeKind !== kind"
        data-testid="model-download-cancel"
        @click="confirmCancel = true"
      />
    </div>

    <q-dialog v-model="confirmCancel">
      <q-card>
        <q-card-section>
          <div class="text-h6">{{ t('modelDownload.cancelTitle') }}</div>
        </q-card-section>
        <q-card-section class="q-pt-none">{{ t('modelDownload.cancelConfirm') }}</q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            no-caps
            class="utd-touch"
            :label="t('modelDownload.cancelKeep')"
            @click="confirmCancel = false"
          />
          <q-btn
            color="negative"
            no-caps
            class="utd-touch"
            :label="t('modelDownload.cancelYes')"
            data-testid="model-download-cancel-confirm"
            @click="cancel"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.utd-touch {
  min-height: 44px;
  min-width: 44px;
}
</style>
