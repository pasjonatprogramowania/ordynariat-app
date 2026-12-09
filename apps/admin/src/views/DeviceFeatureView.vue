<script setup lang="ts">
/**
 * Funkcje urządzenia pielgrzyma (msza na żywo, tłumacz, zapisane offline, asystent).
 * Działają na telefonie pielgrzyma, więc panel pokazuje tylko opis - bez pól i zapisu.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

type DeviceFeature = 'msza' | 'tlumacz' | 'zapisane-offline' | 'asystent'

const props = defineProps<{ feature: DeviceFeature }>()

const { t } = useI18n()

/** Klucz tłumaczenia bez myślnika: `zapisane-offline` -> `zapisaneOffline`. */
const key = computed(() => props.feature.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()))
</script>

<template>
  <div class="q-layout-padding" :data-testid="`admin-feature-${feature}`">
    <div class="text-h6 q-mb-sm">{{ t(`features.${key}.title`) }}</div>
    <p class="text-body1 q-mb-md" data-testid="admin-feature-description">
      {{ t(`features.${key}.description`) }}
    </p>
    <p class="text-body2 feature-note" data-testid="admin-feature-device-note">
      {{ t('features.deviceNote') }}
    </p>
  </div>
</template>

<style scoped>
.feature-note {
  opacity: 0.8;
}
</style>
