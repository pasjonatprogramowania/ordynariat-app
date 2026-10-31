<script setup lang="ts">
/** Ustawienia panelu - motyw i rozmiar tekstu (jak w aplikacji pielgrzyma). */
import { useI18n } from 'vue-i18n'
import { FONT_SCALES, useAdminUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useAdminUiStore()

const fontOptions = FONT_SCALES.map((value) => ({ label: `${value}%`, value }))
</script>

<template>
  <q-page padding>
    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-theme-light-dark" color="accent" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.theme') }}</p>
          <p class="text-body2">{{ ui.dark ? t('settings.themeDark') : t('settings.themeLight') }}</p>
        </div>
        <q-btn outline color="accent" no-caps :label="t('settings.toggleTheme')" @click="ui.toggleDark()" />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-format-size" color="accent" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.fontSize') }}</p>
        </div>
        <q-select
          :model-value="ui.fontScale"
          :options="fontOptions"
          emit-value
          map-options
          outlined
          class="settings-select"
          :aria-label="t('settings.fontSize')"
          @update:model-value="ui.setFontScale"
        />
      </div>
    </q-card>
  </q-page>
</template>

<style scoped>
.settings-select {
  min-width: 110px;
}
</style>
