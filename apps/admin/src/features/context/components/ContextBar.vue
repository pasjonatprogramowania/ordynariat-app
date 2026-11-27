<script setup lang="ts">
/**
 * Pasek kontekstu w nagłówku panelu - organizator zawsze widzi, na której
 * pielgrzymce pracuje. Widoczny na każdym ekranie po zalogowaniu (E3-03).
 * Wybór pielgrzymki otwiera czytelny popup z listą, datami i statusem.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'
import { formatDayMonthYear as formatDate } from '@/utils/dates'
import PilgrimagePickerDialog from './PilgrimagePickerDialog.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const context = useAdminContextStore()

const pickerOpen = ref(false)

const dates = computed(() => {
  const active = context.active
  return active ? `${formatDate(active.startDate)} - ${formatDate(active.endDate)}` : ''
})

/**
 * Zmiana A→B: trasa z jawnym `:id` dostaje nowe id, a widok jest montowany
 * od nowa przez klucz router-view (PR-03). Bez tego tabela zostawała przy A.
 */
const choose = (id: string): void => {
  if (route.meta.contextFromParams === true && route.name) {
    // Najpierw trasa, potem kontekst (afterEach robi syncFromRoute). Odwrotna
    // kolejność montowałaby widok z nowym kluczem, ale starym :id.
    if (String(route.params.id ?? '') === id) {
      context.select(id)
      return
    }
    void router
      .replace({
        name: route.name,
        params: { ...route.params, id },
        query: route.query,
        hash: route.hash,
      })
      .then((failure) => {
        if (!failure) context.select(id)
      })
    return
  }
  context.select(id)
}
</script>

<template>
  <div class="q-pa-md" data-testid="admin-context-bar">
    <span class="text-caption text-grey-7">{{ t('context.label') }}</span>
    <p class="text-body2 text-weight-medium q-mt-xs q-mb-none" data-testid="admin-context-name">
      {{ context.active?.name ?? t('context.missing') }}
    </p>
    <p v-if="dates" class="text-caption text-grey-7 q-mt-xs q-mb-sm">{{ dates }}</p>

    <q-btn
      outline
      no-caps
      color="primary"
      icon="mdi-swap-horizontal"
      :label="context.hasContext ? t('context.change') : t('context.choose')"
      class="full-width q-mt-sm"
      style="min-height: 44px"
      data-testid="admin-context-change"
      @click="pickerOpen = true"
    />

    <PilgrimagePickerDialog
      v-model="pickerOpen"
      :pilgrimages="context.available"
      :active-id="context.activeId"
      @select="choose"
    />
  </div>
</template>
