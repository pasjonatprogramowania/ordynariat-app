<script setup lang="ts">
/** Zapisane punkty na trasie - prywatne punkty pielgrzyma z API (bez cache). */
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { notifyLater } from '@/app/notifyLater'
import { buildNavigationUrl, navigationTarget } from '@/utils/navigation'
import type { UserPoint } from '@ordynariat/shared'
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

const deleteOpen = ref(false)
const pending = ref<UserPoint | null>(null)

const askRemove = (point: UserPoint): void => {
  pending.value = point
  deleteOpen.value = true
}

const restore = async (point: UserPoint): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!id) return
  const restored = await userPoints.add(id, point.name, point.lat, point.lng, point.note)
  notifyLater({
    type: restored ? 'positive' : 'negative',
    message: restored ? t('map.pointRestored') : t('map.pointError'),
  })
}

const confirmRemove = async (): Promise<void> => {
  const point = pending.value
  if (!point) return
  deleteOpen.value = false
  const removed = await userPoints.remove(point.id)
  if (!removed) {
    notifyLater({ type: 'negative', message: t('map.pointError') })
    return
  }
  notifyLater({
    type: 'positive',
    message: t('map.pointRemoved'),
    actions: [{ label: t('map.undo'), color: 'white', handler: () => void restore(point) }],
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
      class="q-mb-sm utd-back-flush"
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
              @click="askRemove(point)"
            />
          </div>
        </q-item-section>
      </q-item>
    </q-list>

    <q-dialog v-model="deleteOpen" persistent>
      <q-card class="q-pa-md" style="min-width: min(320px, 92vw); max-width: 480px">
        <q-card-section class="text-h6">{{ t('map.deletePointTitle') }}</q-card-section>
        <q-card-section class="text-body2">
          {{ t('map.deletePointConfirm', { name: pending?.name ?? '' }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            data-testid="saved-point-delete-confirm"
            :label="t('map.removePoint')"
            @click="confirmRemove"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>
