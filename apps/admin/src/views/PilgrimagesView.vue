<script setup lang="ts">
/** Lista pielgrzymek - tu organizator wybiera kontekst pracy (E3-03). */
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'

const { t } = useI18n()
const router = useRouter()
const context = useAdminContextStore()

onMounted(() => {
  void context.load()
})

const openParticipants = (id: string): void => {
  context.select(id)
  void router.push({ name: 'admin-participants', params: { id } })
}
</script>

<template>
  <q-page padding data-testid="admin-pilgrimages-list">
    <h1 class="text-h5 q-mb-md">{{ t('pilgrimages.title') }}</h1>

    <q-banner v-if="context.error" dense class="bg-negative text-white q-mb-md">
      {{ context.error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="context.load()" />
      </template>
    </q-banner>

    <q-list v-if="!context.loading" bordered separator>
      <q-item v-for="p in context.available" :key="p.id" :data-testid="`admin-pilgrimage-row-${p.id}`">
        <q-item-section>
          <q-item-label>{{ p.name }}</q-item-label>
          <q-item-label caption>{{ p.startDate }} – {{ p.endDate }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-badge :color="p.id === context.activeId ? 'positive' : 'grey-6'">
            {{
              p.id === context.activeId ? t('pilgrimages.active') : t(`pilgrimages.statusLabel.${p.status}`)
            }}
          </q-badge>
        </q-item-section>
        <q-item-section side>
          <q-btn color="primary" no-caps dense :label="t('context.use')" @click="openParticipants(p.id)" />
        </q-item-section>
      </q-item>
    </q-list>

    <q-banner
      v-if="!context.loading && context.available.length === 0 && !context.error"
      dense
      class="bg-info text-white"
    >
      {{ t('pilgrimages.empty') }}
    </q-banner>
  </q-page>
</template>
