<script setup lang="ts">
/**
 * Anonimowe opinie - odpowiednik zakładki „Opinia" u pielgrzyma.
 * Przełącznik ankiety zapisuje ustawienie `feedback_settings`; lista ankiet
 * jest tylko do odczytu, bo rekordy nie mają identyfikatora konta.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Feedback } from '@ordynariat/shared'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { formatDayMonthYear } from '@/utils/dates'

const { t } = useI18n()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()

const anonymousEnabled = ref(false)
const items = ref<Feedback[]>([])
const loading = ref(false)
const busy = ref(false)
const error = ref('')

const readOnly = computed(() => viewMode.isPreview || !session.canEdit)

const load = async (): Promise<void> => {
  loading.value = true
  error.value = ''
  try {
    const [settings, list] = await Promise.all([
      adminRepos.feedback.settings(),
      adminRepos.feedback.listPage({ perPage: 50 }),
    ])
    if (settings.ok) anonymousEnabled.value = settings.data.anonymousEnabled
    else error.value = settings.error.message || t('common.error')
    if (list.ok) items.value = list.data.items
    else error.value = list.error.message || t('common.error')
  } finally {
    loading.value = false
  }
}

const setEnabled = async (next: boolean): Promise<void> => {
  if (readOnly.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await adminRepos.feedback.setAnonymousEnabled(next)
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    anonymousEnabled.value = result.data.anonymousEnabled
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-feedback">
    <div class="text-h6 q-mb-sm">{{ t('feedbackAdmin.title') }}</div>
    <p class="text-body2 q-mb-md">{{ t('feedbackAdmin.note') }}</p>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
    </q-banner>

    <q-toggle
      :model-value="anonymousEnabled"
      :disable="readOnly || busy"
      :label="t('feedbackAdmin.toggle')"
      class="feedback-touch q-mb-md"
      data-testid="admin-feedback-toggle"
      @update:model-value="setEnabled"
    />

    <div v-if="!loading && !items.length && !error" data-testid="admin-feedback-empty">
      {{ t('feedbackAdmin.empty') }}
    </div>

    <q-list v-else separator>
      <q-item v-for="item in items" :key="item.id" data-testid="admin-feedback-item" class="feedback-row">
        <q-item-section>
          <q-item-label caption>{{ formatDayMonthYear(item.createdAt) }}</q-item-label>
          <q-item-label class="feedback-message">{{ item.message }}</q-item-label>
        </q-item-section>
      </q-item>
    </q-list>
  </div>
</template>

<style scoped>
/* Cel dotyku 44x44 px (AGENTS § 14.1). */
.feedback-touch {
  min-height: 44px;
}

/* Treść od użytkownika zawijana, bez poziomego scrolla na 360 px. */
.feedback-message {
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
