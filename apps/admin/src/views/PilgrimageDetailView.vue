<script setup lang="ts">
/** Szczegóły pielgrzymki (E3-06): podgląd rekordu, edycja, archiwizacja. */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Notify } from 'quasar'
import type { Pilgrimage } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos } from '@/stores/adminSession'
import { formatDayMonthYear as formatDate } from '@/utils/dates'
import PilgrimageFormDialog from '@/components/pilgrimages/PilgrimageFormDialog.vue'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? ''))
const item = ref<Pilgrimage | null>(null)
const loading = ref(false)
const error = ref('')
const formOpen = ref(false)
const busy = ref(false)

const fetchDetail = async (): Promise<void> => {
  if (!pilgrimageId.value) return
  error.value = ''
  loading.value = true
  try {
    const result = await adminRepos.pilgrimages.getById(pilgrimageId.value)
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    item.value = result.data
    context.syncFromRoute(pilgrimageId.value)
  } finally {
    loading.value = false
  }
}

/** Po zapisie odświeżamy rekord ORAZ kontekst panelu - flaga czatu zmienia menu bez reloadu. */
const onSaved = (): void => {
  void context.load()
  void fetchDetail()
}

onMounted(() => {
  void context.load()
  void fetchDetail()
})

// Formularz otwarty = nie nadpisujemy pól; zamknięty odświeża rekord z serwera.
useRefreshOnResume(() => {
  void context.load()
  if (!formOpen.value) return fetchDetail()
})

const activeName = computed(() => context.available.find((p) => p.id === context.activeId)?.name ?? '')

const takenSlugs = computed(() => context.available.filter((p) => p.id !== item.value?.id).map((p) => p.slug))

const openParticipants = (): void => {
  if (!item.value) return
  context.select(item.value.id)
  void router.push({ name: 'admin-participants', params: { id: item.value.id } })
}

const backToList = (): void => {
  void router.push({ name: 'admin-pilgrimages' })
}

/* ------------------------- archiwizacja ------------------------- */

const archiveOpen = ref(false)

const confirmArchive = async (): Promise<void> => {
  if (!item.value) return
  busy.value = true
  try {
    const result = await adminRepos.pilgrimages.archive(item.value.id, item.value.updatedAt)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    archiveOpen.value = false
    Notify.create({ type: 'positive', message: t('pilgrimages.archived') })
    await fetchDetail()
    await context.load()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="q-layout-padding">
    <q-btn
      flat
      no-caps
      color="primary"
      class="utd-back-flush"
      :label="t('common.back')"
      @click="backToList"
    />
    <h2 class="text-h5 q-mt-sm q-mb-xs">
      {{ t('pilgrimages.detailTitle') }} — {{ item?.name ?? pilgrimageId }}
    </h2>
    <p class="text-caption q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchDetail" />
      </template>
    </q-banner>

    <div v-if="loading">{{ t('common.loading') }}</div>

    <q-card v-if="!loading && item" flat bordered>
      <q-card-section>
        <div class="text-subtitle1">{{ item.name }}</div>
        <div class="text-caption">{{ item.slug }} · {{ t(`pilgrimages.statusLabel.${item.status}`) }}</div>
        <p class="q-mt-sm">{{ formatDate(item.startDate) }} – {{ formatDate(item.endDate) }}</p>
        <p v-if="item.description">{{ item.description }}</p>
      </q-card-section>

      <q-separator />

      <q-card-section data-testid="admin-pilgrimage-data-policy">
        <div class="text-subtitle2 q-mb-sm">{{ t('pilgrimages.dataPolicy') }}</div>
        <q-list dense>
          <q-item>
            <q-item-section>
              <q-item-label>{{ t('pilgrimages.collectPesel') }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-item-label>{{ item.collectPesel ? t('common.yes') : t('common.no') }}</q-item-label>
            </q-item-section>
          </q-item>
          <q-item>
            <q-item-section>
              <q-item-label>{{ t('pilgrimages.enrollmentOpen') }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-item-label>{{ item.enrollmentOpen ? t('common.yes') : t('common.no') }}</q-item-label>
            </q-item-section>
          </q-item>
          <q-item>
            <q-item-section>
              <q-item-label>{{ t('pilgrimages.capacity') }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-item-label>{{ item.capacity ?? '—' }}</q-item-label>
            </q-item-section>
          </q-item>
          <q-item>
            <q-item-section>
              <q-item-label>{{ t('pilgrimages.retentionMonths') }}</q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-item-label>{{ item.retentionMonths }}</q-item-label>
            </q-item-section>
          </q-item>
        </q-list>
        <p class="text-caption q-mt-sm">{{ t('pilgrimages.dataPolicyHint') }}</p>
      </q-card-section>

      <q-card-actions>
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-pencil"
          class="q-btn--action"
          :label="t('common.edit')"
          @click="formOpen = true"
        />
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-account-group"
          class="q-btn--action"
          :label="t('pilgrimages.participants')"
          @click="openParticipants"
        />
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-archive"
          class="q-btn--action"
          :label="t('pilgrimages.archive')"
          @click="archiveOpen = true"
        />
      </q-card-actions>
    </q-card>

    <PilgrimageFormDialog v-model="formOpen" :pilgrimage="item" :taken-slugs="takenSlugs" @saved="onSaved" />

    <q-dialog v-model="archiveOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('pilgrimages.archive') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('pilgrimages.archiveConfirm', { name: item?.name }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="archiveOpen = false" />
          <q-btn
            color="primary"
            no-caps
            :label="t('common.confirm')"
            :loading="busy"
            @click="confirmArchive"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.q-btn--action {
  min-height: 44px;
}
</style>
