<script setup lang="ts">
/** Ustawienia - motyw, rozmiar tekstu i powiadomienia (P-05). */
import { useI18n } from 'vue-i18n'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { FONT_SCALES, MAP_HEIGHT_DEFAULT, MAP_HEIGHT_MAX, MAP_HEIGHT_MIN, useUiStore } from '@/stores/ui'
import { isPushSupported } from '@/pwa/push'
import PushToggle from '@/features/settings/components/PushToggle.vue'
import BottomNavSettings from '@/features/settings/components/BottomNavSettings.vue'
import MenuTabsSettings from '@/features/settings/components/MenuTabsSettings.vue'

const { t } = useI18n()
const ui = useUiStore()
const pilgrimage = usePilgrimageStore()
/** W APK push webowy nie działa - karta z samym tytułem byłaby martwa (A-11). */
const pushAvailable = isPushSupported()
const fontOptions = FONT_SCALES.map((value) => ({ label: `${value}%`, value }))

/** Suwak emituje null, gdy nie ma wartości - wtedy zostaje zapisana wysokość (#366). */
const onMapHeightInput = (value: number | null): void => {
  if (value !== null) ui.setMapHeight(value)
}
</script>

<template>
  <div class="q-layout-padding settings-page">
    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-theme-light-dark" color="primary" size="28px" />
        <div class="col">
          <h2 class="text-body1 text-weight-bold q-ma-none">{{ t('settings.theme') }}</h2>
          <p class="text-body1">{{ ui.dark ? t('settings.themeDark') : t('settings.themeLight') }}</p>
        </div>
        <q-btn outline color="primary" no-caps :label="t('settings.toggleTheme')" @click="ui.toggleDark()" />
      </div>
    </q-card>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-format-size" color="primary" size="28px" />
        <div class="col">
          <h2 class="text-body1 text-weight-bold q-ma-none">{{ t('settings.fontSize') }}</h2>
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

    <q-card flat bordered class="q-pa-md q-mb-md">
      <div class="row items-center q-gutter-md">
        <q-icon name="mdi-map-outline" color="primary" size="28px" />
        <div class="col">
          <h2 class="text-body1 text-weight-bold q-ma-none">{{ t('settings.mapHeight') }}</h2>
          <p class="text-body2 text-grey-8 map-height-hint">{{ t('settings.mapHeightHint') }}</p>
        </div>
      </div>
      <q-slider
        :model-value="ui.mapHeight"
        :min="MAP_HEIGHT_MIN"
        :max="MAP_HEIGHT_MAX"
        :step="5"
        label
        label-always
        :label-value="`${ui.mapHeight}%`"
        color="primary"
        :aria-label="t('settings.mapHeight')"
        class="q-mt-sm map-height-slider"
        @update:model-value="onMapHeightInput"
      />
      <q-btn
        flat
        no-caps
        color="primary"
        icon="mdi-restore"
        :label="t('settings.mapHeightReset', { value: MAP_HEIGHT_DEFAULT })"
        class="q-btn--action"
        :disable="ui.mapHeight === MAP_HEIGHT_DEFAULT"
        data-testid="map-height-reset"
        @click="ui.setMapHeight(MAP_HEIGHT_DEFAULT)"
      />
    </q-card>

    <BottomNavSettings />

    <MenuTabsSettings />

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
  </div>
</template>

<style scoped>
/* Desktop: panel ustawień nie rozciąga się na całą szerokość treści. */
.settings-page {
  max-width: 760px;
  margin: 0 auto;
}

.settings-select {
  min-width: 110px;
}

.map-height-hint {
  max-width: 480px;
  font-size: var(--fs-md);
  line-height: 1.4;
  text-wrap: pretty;
}

.map-height-slider {
  max-width: 480px;
}

/* Dotyk: tor suwaka min. 44 px wysokości (AGENTS.md § 14). */
.map-height-slider :deep(.q-slider__track-container) {
  padding: 20px 0;
}

/* Wartość % musi być czytelna dla osób 30–70 lat (16 px, nie 12 px). */
.map-height-slider :deep(.q-slider__text) {
  font-size: var(--fs-md);
}

/*
 * Ciemny motyw: etykieta suwaka ma tło `currentColor` = jasny akcent
 * (#93A7B1), więc domyślny biały tekst daje 2,4:1. Ciemny token daje 6:1.
 */
body.body--dark .map-height-slider :deep(.q-slider__text) {
  color: var(--q-dark);
}
</style>
