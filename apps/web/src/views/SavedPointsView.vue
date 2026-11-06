<script setup lang="ts">
/** Zapisane punkty na trasie - prywatne punkty pielgrzyma z API (bez cache). */
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { notifyLater } from '@/app/notifyLater'
import { buildNavigationUrl, navigationTarget } from '@/utils/navigation'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useUserPointsStore } from '@/stores/userPoints'

const { t } = useI18n()
const pilgrimage = usePilgrimageStore()
const userPoints = useUserPointsStore()

onMounted(() => {
  const id = pilgrimage.active?.id
  if (id) void userPoints.load(id)
})

const navigationUrl = (lat: number, lng: number, label?: string): string =>
  buildNavigationUrl(lat, lng, { label })

const remove = async (id: string): Promise<void> => {
  const removed = await userPoints.remove(id)
  notifyLater({
    type: removed ? 'positive' : 'negative',
    message: removed ? t('map.pointRemoved') : t('map.pointError'),
  })
}
</script>

<template>
  <div class="q-layout-padding">
    <q-btn
      flat
      color="primary"
      no-caps
      icon="mdi-arrow-left"
      :label="t('common.back')"
      :to="{ name: 'mapa' }"
      class="q-mb-sm"
    />
    <h2 class="text-h5 q-mb-md">{{ t('map.savedPoints') }}</h2>

    <EmptyState v-if="!userPoints.points.length" icon="mdi-map-marker-off-outline" :title="t('map.empty')" />

    <q-list v-else bordered separator>
      <q-item v-for="point in userPoints.points" :key="point.id">
        <q-item-section>
          <q-item-label>{{ point.name }}</q-item-label>
          <q-item-label caption>{{ point.note }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <div class="row">
            <q-btn
              flat
              dense
              round
              icon="mdi-navigation"
              :href="navigationUrl(point.lat, point.lng, point.name)"
              :target="navigationTarget(navigationUrl(point.lat, point.lng, point.name))"
              rel="noopener"
              :aria-label="t('plan.navigate')"
            />
            <q-btn
              flat
              dense
              round
              icon="mdi-delete-outline"
              color="negative"
              :aria-label="t('map.removePoint')"
              @click="remove(point.id)"
            />
          </div>
        </q-item-section>
      </q-item>
    </q-list>
  </div>
</template>
