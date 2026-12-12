<script setup lang="ts">
/**
 * Asystent AI (ADR-0064, issue #358). Domyślnie model w telefonie (wspólny Qwen3 weryfikatora),
 * opcjonalnie OpenRouter z kluczem użytkownika po zgodzie. Widok wypełnia ekran od paska do stopki;
 * w jednym wierszu: nowa rozmowa, historia rozmów, dokumenty i menu modelu.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { assistantLocalModel, openRouterReady, type AssistantSettings } from '@ordynariat/shared'
import AssistantChat from '@/features/assistant/AssistantChat.vue'
import AssistantConsentCard from '@/features/assistant/AssistantConsentCard.vue'
import AssistantDocuments from '@/features/assistant/AssistantDocuments.vue'
import AssistantLocalCard from '@/features/assistant/AssistantLocalCard.vue'
import AssistantModelMenu, { type ModelChoice } from '@/features/assistant/AssistantModelMenu.vue'
import { createOpenRouterProvider } from '@/features/assistant/provider'
import { loadAssistantSettings, saveAssistantSettings } from '@/features/assistant/settings'
import { useLocalAssistantModel } from '@/features/assistant/useLocalAssistantModel'

const { t } = useI18n()
const settings = ref<AssistantSettings>(loadAssistantSettings())
const remote = computed(() => openRouterReady(settings.value))
const remoteProvider = computed(() => createOpenRouterProvider(settings.value.apiKey))
const showConsent = ref(false)
const local = useLocalAssistantModel({ model: () => settings.value.localModel })
const confirmRemove = ref(false)
const chatRef = ref<InstanceType<typeof AssistantChat> | null>(null)
const docsRef = ref<InstanceType<typeof AssistantDocuments> | null>(null)

onMounted(() => {
  if (!remote.value) local.check()
})

const update = (next: AssistantSettings): void => {
  saveAssistantSettings(next)
  settings.value = loadAssistantSettings()
  showConsent.value = false
  // Jeden duży model w pamięci (ADR-0064 pkt 2): OpenRouter nie potrzebuje modelu w telefonie.
  if (remote.value) local.release()
}
const disable = (): void => {
  update({ ...settings.value, mode: 'local', apiKey: '' })
  local.check()
}
/** OpenRouter wymaga zgody; powrót do telefonu usuwa klucz i historię po potwierdzeniu w rozmowie. */
const selectModel = (choice: ModelChoice): void => {
  if (choice === 'openrouter') {
    showConsent.value = true
    return
  }
  const changed = choice !== settings.value.localModel
  if (changed) update({ ...settings.value, localModel: choice })
  if (remote.value) chatRef.value?.askDisable()
  else if (changed) {
    // Jeden model w pamięci (ADR-0081): poprzedni znika, wybrany wstaje przy pierwszym pytaniu.
    local.release()
    local.check()
  }
  if (!remote.value) showConsent.value = false
}
const modelLabels = {
  small: 'assistant.localModelSmall',
  standard: 'assistant.localModelStandard',
  medium: 'assistant.localModelMedium',
} as const
const currentModelName = computed(() => t(modelLabels[settings.value.localModel]))
const chatOpen = computed(() => remote.value || (!showConsent.value && local.status.value === 'ready'))
</script>

<template>
  <div class="assistant-page">
    <div class="assistant-page__inner">
      <div class="assistant-page__toolbar" data-testid="assistant-toolbar">
        <!-- Telefon: akcje w menu ☰; komputer: przyciski obok siebie. -->
        <q-btn
          flat
          round
          icon="mdi-menu"
          class="xs assistant-page__btn"
          :aria-label="t('assistant.actionsMenu')"
          data-testid="assistant-menu"
        >
          <q-menu anchor="bottom left" self="top left">
            <q-list>
              <q-item
                v-if="chatOpen"
                v-close-popup
                clickable
                class="assistant-page__menu-item"
                :disable="chatRef?.disabling"
                data-testid="assistant-menu-new"
                @click="chatRef?.newConversation()"
              >
                <q-item-section avatar><q-icon name="mdi-plus" aria-hidden="true" /></q-item-section>
                <q-item-section>{{ t('assistant.newConversation') }}</q-item-section>
              </q-item>
              <q-item
                v-if="chatOpen"
                v-close-popup
                clickable
                class="assistant-page__menu-item"
                data-testid="assistant-menu-history"
                @click="chatRef?.showHistory()"
              >
                <q-item-section avatar><q-icon name="mdi-history" aria-hidden="true" /></q-item-section>
                <q-item-section>{{ t('assistant.history') }}</q-item-section>
              </q-item>
              <q-item
                v-close-popup
                clickable
                class="assistant-page__menu-item"
                data-testid="assistant-menu-docs"
                @click="docsRef?.show()"
              >
                <q-item-section avatar>
                  <q-icon name="mdi-file-document-outline" aria-hidden="true" />
                </q-item-section>
                <q-item-section>{{ t('assistant.documentsTitle') }}</q-item-section>
                <q-item-section side>{{ docsRef?.count ?? 0 }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
        <div class="gt-xs assistant-page__actions">
          <q-btn
            v-if="chatOpen"
            flat
            no-caps
            no-wrap
            icon="mdi-plus"
            class="assistant-page__btn"
            :label="t('assistant.newConversation')"
            :disable="chatRef?.disabling"
            data-testid="assistant-new"
            @click="chatRef?.newConversation()"
          />
          <q-btn
            v-if="chatOpen"
            flat
            no-caps
            no-wrap
            icon="mdi-history"
            class="assistant-page__btn"
            :label="t('assistant.history')"
            data-testid="assistant-history-open"
            @click="chatRef?.showHistory()"
          />
          <AssistantDocuments ref="docsRef" />
        </div>
        <q-space />
        <AssistantModelMenu
          :current="remote || showConsent ? 'openrouter' : settings.localModel"
          :disable="chatRef?.disabling || local.status.value === 'downloading'"
          :can-remove="!remote && !showConsent && local.status.value === 'ready'"
          @select="selectModel"
          @remove="confirmRemove = true"
        />
      </div>

      <AssistantChat
        v-if="remote"
        ref="chatRef"
        :key="`${settings.apiKey}:${settings.model}`"
        :provider="remoteProvider"
        :model="settings.model"
        @disable="disable"
        @attach="docsRef?.pick()"
      />
      <AssistantConsentCard
        v-else-if="showConsent"
        @enable="(next) => update({ ...settings, ...next })"
        @back="showConsent = false"
      />
      <AssistantChat
        v-else-if="local.status.value === 'ready'"
        ref="chatRef"
        key="local"
        local
        :provider="local.provider"
        :model="assistantLocalModel(settings.localModel).repo"
        :phase="local.phase?.value"
        :phase-tool-name="local.phaseToolName?.value"
        :local-model-key="settings.localModel"
        @attach="docsRef?.pick()"
      />
      <AssistantLocalCard
        v-else
        :status="local.status.value"
        :error="local.error.value"
        :size-mb="assistantLocalModel(settings.localModel).sizeMb"
        @download="local.download()"
      />

      <q-dialog v-model="confirmRemove">
        <q-card class="assistant-page__dialog" data-testid="assistant-remove-dialog">
          <q-card-section>
            <p class="text-subtitle1 q-mb-sm">{{ t('assistant.removeModelTitle') }}</p>
            <p class="text-body2 q-mb-none">
              {{ t('assistant.removeModelConfirm', { name: currentModelName }) }}
            </p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn v-close-popup flat no-caps class="assistant-page__btn" :label="t('common.cancel')" />
            <q-btn
              v-close-popup
              unelevated
              no-caps
              color="negative"
              class="assistant-page__btn"
              :label="t('assistant.removeModelAction')"
              data-testid="assistant-remove-confirm"
              @click="local.remove()"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </div>
  </div>
</template>

<style scoped>
.assistant-page {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  padding: 12px 16px 8px;
}
.assistant-page__inner {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 720px;
  min-height: 0;
  margin: 0 auto;
  /* Karty zgody i pobrania modelu mogą być wyższe niż ekran; rozmowa wypełnia go dokładnie. */
  overflow-y: auto;
  overflow-x: hidden;
}
.assistant-page__toolbar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.assistant-page__btn {
  min-height: 44px;
  min-width: 44px;
  border-radius: 12px;
}
.assistant-page__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.assistant-page__menu-item {
  min-height: 48px;
}
</style>
