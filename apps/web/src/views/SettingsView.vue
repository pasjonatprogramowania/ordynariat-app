<script setup lang="ts">
/** Ustawienia - motyw, rozmiar tekstu. Język: tylko polski w v1 (ADR-0008). */
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useUiStore()
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('settings.title') }}</h1>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-theme-light-dark" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.theme') }}</p>
          <p class="text-body2">{{ ui.dark ? t('settings.themeDark') : t('settings.themeLight') }}</p>
        </div>
        <q-btn outline color="primary" no-caps :label="t('settings.toggleTheme')" @click="ui.toggleDark()" />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-format-size" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.bigText') }}</p>
          <p class="text-body2">{{ ui.bigText ? t('common.on') : t('common.off') }}</p>
        </div>
        <q-btn
          outline
          color="primary"
          no-caps
          :label="t('settings.toggleBigText')"
          @click="ui.toggleBigText()"
        />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-translate" color="primary" size="28px" />
        <div>
          <p class="text-body1 text-weight-bold">{{ t('settings.language') }}</p>
          <p class="text-body2">Polski</p>
        </div>
      </div>
    </q-card>
  </q-page>
</template>
