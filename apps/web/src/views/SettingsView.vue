<script setup lang="ts">
/** Ustawienia - motyw, rozmiar tekstu. Język: tylko polski w v1 (ADR-0008). */
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/ui'
import { getPerformanceReport } from '@/app/performance/report'

const { t } = useI18n()
const ui = useUiStore()
/** Mediana z lokalnych pomiarów startu - tylko liczby, bez danych osobowych (P-10). */
const performanceReport = getPerformanceReport()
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

    <q-card flat bordered class="q-pa-md q-mt-md" data-testid="app-status">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-clock-outline" color="primary" size="28px" />
        <div>
          <p class="text-body1 text-weight-bold">{{ t('settings.status') }}</p>
          <p class="text-body2">
            {{ t('settings.firstRenderMedian') }}:
            {{ performanceReport.median?.firstContentfulPaintMs ?? '—' }} ms ({{
              performanceReport.samples.length
            }})
          </p>
        </div>
      </div>
    </q-card>
  </q-page>
</template>
