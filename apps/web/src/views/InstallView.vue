<script setup lang="ts">
/**
 * Instalacja PWA (issue #423): natywny prompt na Chromium i instrukcje
 * krok po kroku dla Chrome, Firefoksa i Safari.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { detectInstallBrowser, usePwaInstall, type InstallBrowser } from '@/pwa/install'

type Place = 'phone' | 'computer'

const { t, tm } = useI18n()
const { canInstall, installed, promptInstall } = usePwaInstall()

/** APK jest z definicji zainstalowana - nie proponujemy instalacji PWA. */
const inNativeApp = isCordovaApp()
const done = computed(() => installed.value || inNativeApp)

const browser = ref<InstallBrowser>(
  detectInstallBrowser(navigator.userAgent, { maxTouchPoints: navigator.maxTouchPoints }),
)
const browserOptions = computed(() => [
  { label: t('install.browsers.chrome'), value: 'chrome' },
  { label: t('install.browsers.firefox'), value: 'firefox' },
  { label: t('install.browsers.safari'), value: 'safari' },
])
const places: Place[] = ['phone', 'computer']

/** Wybór z QBtnToggle jest dynamiczny - zawężamy go do znanych wartości. */
const setBrowser = (value: unknown): void => {
  if (value === 'chrome' || value === 'firefox' || value === 'safari') browser.value = value
}

const steps = (place: Place): string[] => {
  const value: unknown = tm(`install.steps.${browser.value}.${place}`)
  return Array.isArray(value) ? value.filter((step): step is string => typeof step === 'string') : []
}

const onInstall = (): void => {
  void promptInstall()
}
</script>

<template>
  <div class="q-layout-padding">
    <q-card v-if="done" flat bordered class="q-pa-md" data-testid="install-done">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-check-circle" color="primary" size="32px" />
        <p class="text-body1 q-my-none">{{ t('install.alreadyInstalled') }}</p>
      </div>
    </q-card>

    <template v-else>
      <q-card flat bordered class="q-pa-md q-mb-md">
        <p class="text-body1">{{ t('install.intro') }}</p>
        <q-btn
          v-if="canInstall"
          color="primary"
          no-caps
          class="full-width install-cta"
          :label="t('install.installNow')"
          data-testid="install-cta"
          @click="onInstall"
        />
        <p v-else class="text-body2 text-grey-7 q-mb-none" data-testid="install-manual-hint">
          {{ t('install.manualHint') }}
        </p>
      </q-card>

      <q-card flat bordered class="q-pa-md">
        <p class="text-body1 text-weight-bold q-mb-sm">{{ t('install.chooseBrowser') }}</p>
        <q-btn-toggle
          :model-value="browser"
          :options="browserOptions"
          no-caps
          unelevated
          spread
          toggle-color="primary"
          class="install-browsers"
          data-testid="install-browsers"
          :aria-label="t('install.chooseBrowser')"
          @update:model-value="setBrowser"
        />
        <div v-for="place in places" :key="place" class="q-mt-md">
          <p class="text-body1 text-weight-bold q-mb-xs">{{ t(`install.${place}`) }}</p>
          <ol class="install-steps q-pl-md q-mb-none">
            <li v-for="(step, index) in steps(place)" :key="index" class="text-body2 q-mb-xs">
              {{ step }}
            </li>
          </ol>
        </div>
      </q-card>
    </template>
  </div>
</template>

<style scoped>
.install-cta {
  min-height: 48px;
}

.install-steps {
  line-height: 1.5;
}
</style>
