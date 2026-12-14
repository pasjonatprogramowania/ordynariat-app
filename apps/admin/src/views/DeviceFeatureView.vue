<script setup lang="ts">
/**
 * Funkcje aplikacji pielgrzyma (msza na żywo, tłumacz, asystent - ADR-0090).
 * Dostępne dla personelu 1 kliknięciem z przekazaniem sesji i kontekstu pielgrzymki.
 */
import { useI18n } from 'vue-i18n'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { type AppFeaturePath, userAppFeatureHref } from '@/utils/userAppHref'

const props = defineProps<{ feature: AppFeaturePath }>()

const { t } = useI18n()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const openFeature = (): void => {
  session.handoffToWeb(context.activeId)
  window.location.assign(userAppFeatureHref(props.feature))
}
</script>

<template>
  <div class="q-layout-padding" :data-testid="`admin-feature-${feature}`">
    <div class="text-h6 q-mb-sm">{{ t(`features.${feature}.title`) }}</div>
    <p class="text-body1 q-mb-md" data-testid="admin-feature-description">
      {{ t(`features.${feature}.description`) }}
    </p>
    <p class="text-body2 feature-note q-mb-md" data-testid="admin-feature-device-note">
      {{ t('features.deviceNote') }}
    </p>
    <q-btn
      color="primary"
      no-caps
      icon="mdi-open-in-new"
      class="feature-open-btn q-btn--action"
      :label="t('features.openAction')"
      data-testid="admin-feature-open"
      @click="openFeature"
    />
  </div>
</template>

<style scoped>
.feature-note {
  opacity: 0.8;
}
.feature-open-btn {
  min-height: 44px;
}
</style>
