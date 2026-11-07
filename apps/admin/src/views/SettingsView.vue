<script setup lang="ts">
/** Ustawienia panelu: motyw, rozmiar tekstu i wersja (odpowiednik ustawień pielgrzyma, tylko lokalne). */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Dark } from 'quasar'
import {
  FONT_SCALES,
  applyAdminTextScale,
  applyAdminTheme,
  persistAdminPrefs,
  readAdminPrefs,
} from '@/utils/uiPrefs'

const { t } = useI18n()

const stored = readAdminPrefs()
// Bez zapisanych preferencji zachowujemy aktualny motyw (nie wymuszamy jasnego).
const dark = ref(stored?.dark ?? Dark.isActive)
const fontScale = ref(stored?.fontScale ?? 100)

const applyTheme = (): void => applyAdminTheme(dark.value)
const applyTextScale = (): void => applyAdminTextScale(fontScale.value)

const persist = (): void => {
  persistAdminPrefs({ dark: dark.value, fontScale: fontScale.value })
}

const toggleDark = (): void => {
  dark.value = !dark.value
  persist()
  applyTheme()
}

const setFontScale = (value: number): void => {
  fontScale.value = value
  persist()
  applyTextScale()
}

const fontOptions = FONT_SCALES.map((value) => ({ label: `${value}%`, value }))
const themeLabel = computed(() => (dark.value ? t('settings.themeDark') : t('settings.themeLight')))

/**
 * Wersja panelu z builda (ten sam wzorzec co SystemStatusView) - tylko do odczytu.
 * Odpowiednik karty wersji z aplikacji pielgrzyma; bez przycisku aktualizacji,
 * bo admin nie ma mechanizmu PWA update-prompt.
 */
const adminVersion = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0'

applyTheme()
applyTextScale()
</script>

<template>
  <div class="q-layout-padding">
    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-theme-light-dark" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.theme') }}</p>
          <p class="text-body2 text-grey-7">{{ themeLabel }}</p>
        </div>
        <q-btn
          outline
          color="primary"
          no-caps
          class="q-btn--action"
          :label="t('settings.toggleTheme')"
          @click="toggleDark"
        />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-format-size" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('settings.fontSize') }}</p>
          <p class="text-caption text-grey-7">{{ t('settings.fontSizeHint') }}</p>
        </div>
        <q-select
          :model-value="fontScale"
          :options="fontOptions"
          emit-value
          map-options
          outlined
          :aria-label="t('settings.fontSize')"
          @update:model-value="setFontScale"
        />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md q-mt-md" data-testid="settings-version">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-information-outline" color="primary" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ t('status.adminVersion') }}</p>
          <p class="text-body2 text-grey-7">{{ adminVersion }}</p>
        </div>
      </div>
    </q-card>
  </div>
</template>
