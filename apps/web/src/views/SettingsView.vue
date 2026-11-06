<script setup lang="ts">
/** Ustawienia - motyw, rozmiar tekstu, aktualizacje i stan aplikacji (P-05, P-10). */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { FONT_SCALES, useUiStore } from '@/stores/ui'
import { getPerformanceReport } from '@/app/performance/report'
import { isPushSupported } from '@/pwa/push'
import PushToggle from '@/features/settings/components/PushToggle.vue'

const { t } = useI18n()
const ui = useUiStore()
const pilgrimage = usePilgrimageStore()
const { checkForUpdate } = useUpdatePrompt()
const appVersion = import.meta.env.VITE_APP_VERSION ?? '0.1.0'
const checking = ref(false)
/** W APK push webowy nie działa - karta z samym tytułem byłaby martwa (A-11). */
const pushAvailable = isPushSupported()
const fontOptions = FONT_SCALES.map((value) => ({ label: `${value}%`, value }))

/** Mediana z lokalnych pomiarów startu - tylko liczby, bez danych osobowych (P-10). */
const performanceReport = getPerformanceReport()

const checkUpdates = async (): Promise<void> => {
  checking.value = true
  try {
    await checkForUpdate()
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <div class="q-layout-padding">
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
          <p class="text-body1 text-weight-bold">{{ t('settings.fontSize') }}</p>
          <p class="text-caption text-grey-7">{{ t('settings.fontSizeHint') }}</p>
        </div>
        <q-select
          :model-value="ui.fontScale"
          name="font-size"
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

    <q-card flat bordered class="q-pa-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-translate" color="primary" size="28px" />
        <div>
          <p class="text-body1 text-weight-bold">{{ t('settings.language') }}</p>
          <p class="text-body2">Polski</p>
        </div>
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md q-mt-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-update" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.version') }}</p>
          <p class="text-body2">{{ appVersion }}</p>
        </div>
        <q-btn
          outline
          color="primary"
          no-caps
          :loading="checking"
          :label="t('settings.checkUpdates')"
          data-testid="check-updates"
          class="full-width q-mt-sm q-btn--action"
          @click="checkUpdates"
        />
      </div>
    </q-card>

    <q-card v-if="pushAvailable && pilgrimage.active?.id" flat bordered class="q-pa-md q-mt-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-bullhorn" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('calendar.pushTitle') }}</p>
        </div>
      </div>
      <PushToggle
        :pilgrimage-id="pilgrimage.active.id"
        :privacy-policy-url="pilgrimage.active.privacyPolicyUrl"
      />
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
  </div>
</template>

<style scoped>
.settings-select {
  min-width: 110px;
}
</style>
