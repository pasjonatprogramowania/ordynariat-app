<script setup lang="ts">
/**
 * Baner braku kontekstu - zamiast pustego ekranu pokazuje, co zrobić.
 * Guard nadal przekierowuje trasy kontekstowe; baner jest widoczny
 * na ekranach, do których organizator może wejść bez wyboru pielgrzymki.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { QBanner, QBtn, QIcon } from 'quasar'
import { useAdminContextStore } from '@/stores/adminContext'
import PilgrimagePickerDialog from './PilgrimagePickerDialog.vue'

const { t } = useI18n()
const context = useAdminContextStore()
const pickerOpen = ref(false)
</script>

<template>
  <QBanner dense class="bg-warning text-black" data-testid="admin-context-missing">
    <template #avatar>
      <QIcon name="mdi-alert-outline" />
    </template>
    {{ context.available.length ? t('context.missingHint') : t('context.noAssigned') }}
    <template #action>
      <QBtn
        v-if="context.available.length"
        flat
        dense
        no-caps
        :label="t('context.choose')"
        @click="pickerOpen = true"
      />
    </template>
  </QBanner>

  <PilgrimagePickerDialog
    v-model="pickerOpen"
    :pilgrimages="context.available"
    :active-id="context.activeId"
    @select="context.select"
  />
</template>
