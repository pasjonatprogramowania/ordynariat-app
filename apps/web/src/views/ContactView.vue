<script setup lang="ts">
/** Kontakt i wsparcie - osoby z API dla aktywnej pielgrzymki. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { Person } from '@ordynariat/shared'
import { useOfflineStore } from '@/stores/offline'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const people = ref<Person[]>([])
const loading = ref(false)
const error = ref('')
/** Dane z jawnej migawki offline - pokazywane wyłącznie z oznaczeniem offline. */
const offlineFallback = ref(false)

/** Kontakty zapisane offline - tylko tej pielgrzymki. Store może nie istnieć w lekkich testach - wtedy brak fallbacku. */
const readOfflineContacts = (pilgrimageId: string): Person[] => {
  try {
    return useOfflineStore().contactsFor(pilgrimageId)
  } catch {
    return []
  }
}

/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id || pilgrimage.activeId)

const telHref = (phone: string): string => `tel:${phone.replace(/\s/g, '')}`

const fetchPeople = async (): Promise<void> => {
  // Każde wejście, także wylogowanie, unieważnia żądanie w locie: jego odpowiedź nie trafi do migawki.
  const current = ++requestId
  const id = pilgrimageId.value
  // Gość widzi bramkę logowania - żadnych żądań do API.
  if (!session.isAuthenticated || !id) {
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  offlineFallback.value = false
  people.value = []
  try {
    const repos = await session.loadRepos()
    const result = await repos.people.list(id)
    // Po wylogowaniu odpowiedź nie może zapisać kontaktów w migawce (ADR-0010, ADR-0072 pkt 5).
    if (current !== requestId || !session.isAuthenticated) return
    if (!result.ok) {
      // Migawka tylko przy błędzie przejściowym (sieć, timeout, 429, 500, 502, 503, 504); 403 to błąd.
      const saved = result.error.retryable ? readOfflineContacts(id) : []
      if (saved.length > 0) {
        people.value = saved
        offlineFallback.value = true
        return
      }
      error.value = result.error.message || t('common.error')
      return
    }
    people.value = result.data
    try {
      useOfflineStore().saveContacts(id, result.data)
    } catch {
      /* brak aktywnej Pinii w lekkim teście */
    }
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch([pilgrimageId, () => session.isAuthenticated], () => void fetchPeople(), { immediate: true })
</script>

<template>
  <div class="q-layout-padding">
    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('contact.loginRequired')"
      :action-label="t('account.loginCta')"
      @action="router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <q-banner v-if="error" class="bg-warning text-white q-mb-md" role="alert">
        {{ error }}
        <template #action>
          <q-btn flat no-caps :label="t('common.retry')" @click="fetchPeople" />
        </template>
      </q-banner>

      <q-banner
        v-if="offlineFallback"
        data-testid="contact-offline-hint"
        class="bg-info text-white q-mb-md"
        role="status"
      >
        {{ t('offline.banner') }}
      </q-banner>

      <ListSkeleton v-if="loading && !people.length" :rows="3" />

      <EmptyState
        v-else-if="!loading && !people.length && !error"
        icon="mdi-account-outline"
        :title="t('contact.empty')"
      />

      <div v-else>
        <q-card v-for="person in people" :key="person.id" flat bordered class="q-pa-md q-mb-sm">
          <div class="row items-start q-gutter-md">
            <q-icon name="mdi-account-outline" color="primary" size="28px" />
            <div class="col">
              <p class="text-body1 text-weight-bold">{{ person.name }}</p>
              <p v-if="person.role" class="text-body2">{{ person.role }}</p>
              <p v-if="person.notes" class="text-body2">{{ person.notes }}</p>
              <div class="row q-gutter-sm q-mt-sm">
                <q-btn
                  v-if="person.phone"
                  color="primary"
                  no-caps
                  icon="mdi-phone"
                  class="q-btn--action"
                  :label="t('contact.call')"
                  :aria-label="`${t('contact.call')}: ${person.name}`"
                  :href="telHref(person.phone)"
                />
                <a v-if="person.email" class="utd-contact-mail" :href="`mailto:${person.email}`">
                  {{ person.email }}
                </a>
              </div>
            </div>
          </div>
        </q-card>
      </div>
    </template>
  </div>
</template>

<style scoped>
.utd-contact-mail {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: inherit;
}
</style>
