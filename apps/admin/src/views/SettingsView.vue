<script setup lang="ts">
/** Ustawienia panelu: motyw jasny/ciemny i rozmiar tekstu (spójne z aplikacją pielgrzyma). */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Dark, setCssVar } from 'quasar'
import { ordinariatBrand, ordinariatDarkBrand } from '@ordynariat/ui'

const { t } = useI18n()

const KEY = 'ordynariat-admin:prefs'
const FONT_SCALES = [100, 112, 125, 137] as const

const read = (): { dark: boolean; fontScale: number } | null => {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { dark?: unknown; fontScale?: unknown }
    return {
      dark: parsed.dark === true,
      fontScale: typeof parsed.fontScale === 'number' ? parsed.fontScale : 100,
    }
  } catch {
    return null
  }
}

const stored = read()
// Bez zapisanych preferencji zachowujemy aktualny motyw (nie wymuszamy jasnego).
const dark = ref(stored?.dark ?? Dark.isActive)
const fontScale = ref(stored?.fontScale ?? 100)

const applyBrand = (dark: boolean): void => {
  const brand = dark ? ordinariatDarkBrand : ordinariatBrand
  for (const [name, value] of Object.entries(brand)) {
    if (typeof value === 'string') setCssVar(name, value)
  }
}

const applyTheme = (): void => {
  Dark.set(dark.value)
  applyBrand(dark.value)
  document.documentElement.style.backgroundColor = dark.value ? '#121212' : '#D2D1CB'
}

const applyTextScale = (): void => {
  document.documentElement.style.fontSize = fontScale.value === 100 ? '' : `${fontScale.value}%`
}

const persist = (): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ dark: dark.value, fontScale: fontScale.value }))
  } catch {
    /* ignore */
  }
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

applyTheme()
applyTextScale()
</script>

<template>
  <q-page padding>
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
  </q-page>
</template>
