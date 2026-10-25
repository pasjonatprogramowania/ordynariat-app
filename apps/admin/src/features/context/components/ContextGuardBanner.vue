<script setup lang="ts">
/**
 * Baner braku kontekstu - zamiast pustego ekranu pokazuje, co zrobić.
 * Guard nadal przekierowuje trasy kontekstowe; baner jest widoczny
 * na ekranach, do których organizator może wejść bez wyboru pielgrzymki.
 */
import { useI18n } from 'vue-i18n'
import { QBanner, QBtn, QIcon } from 'quasar'

const { t } = useI18n()
</script>

<template>
  <QBanner dense class="bg-warning text-black" data-testid="admin-context-missing">
    <template #avatar>
      <QIcon name="mdi-alert-outline" />
    </template>
    {{ t('context.missingHint') }}
    <template #action>
      <QBtn flat dense no-caps :label="t('context.choose')" :to="{ name: 'admin-pilgrimages' }" />
    </template>
  </QBanner>
</template>
