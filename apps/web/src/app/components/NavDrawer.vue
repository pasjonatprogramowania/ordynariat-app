<script setup lang="ts">
/**
 * Nawigacja boczna (menu) - ładowana po pierwszym renderze (P-09).
 * QList/QItem są potrzebne dopiero po otwarciu szuflady, więc nie obciążają startu.
 * Pozycje czyta z rejestru `navTabs` (issue #365), tak jak pasek i ustawienia.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { NAV_TABS, isMenuTabVisible, type NavAccessContext, type TabSection } from '@/app/navTabs'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const feedback = useFeedbackStore()
/** W APK instalacja PWA nie ma sensu - pozycja tylko w wersji web (poza rejestrem paska). */
const inNativeApp = isCordovaApp()

const confirmLogout = ref(false)

/** Dwie sekcje oddzielone separatorem, w kolejności menu z rejestru. */
const sections = computed(() => {
  const ctx: NavAccessContext = {
    authenticated: session.isAuthenticated,
    feedbackEnabled: feedback.anonymousEnabled,
  }
  const order: TabSection[] = ['general', 'pilgrimage']
  return order.map((section) => ({
    key: section,
    tabs: NAV_TABS.filter((tab) => tab.section === section && isMenuTabVisible(tab, ctx)),
  }))
})

const logout = async (): Promise<void> => {
  confirmLogout.value = false
  try {
    // Store czatu ładowany dopiero przy wylogowaniu - poza grafem startowym (P-09).
    const { useChatStore } = await import('@/stores/chat')
    const chat = useChatStore()
    chat.stopRealtime()
    chat.resetState()
  } finally {
    session.logout()
    // Ekran publiczny: po wylogowaniu nie wracamy na trasę wymagającą auth
    // (strażnik i tak odbiłby do logowania z mylącym `?redirect=`).
    void router.replace({ name: 'logowanie' })
  }
}
</script>

<template>
  <q-list tag="nav" role="navigation" :aria-label="t('common.menu')" data-testid="nav-drawer">
    <template v-for="(section, index) in sections" :key="section.key">
      <q-separator v-if="index > 0" class="q-my-sm" />
      <q-item
        v-for="tab in section.tabs"
        :key="tab.id"
        clickable
        :to="{ name: tab.id }"
        :data-testid="tab.testId"
      >
        <q-item-section avatar><q-icon :name="tab.icon" /></q-item-section>
        <q-item-section>{{ t(tab.titleKey) }}</q-item-section>
      </q-item>
      <q-item
        v-if="section.key === 'general' && !inNativeApp"
        clickable
        :to="{ name: 'zainstaluj' }"
        data-testid="nav-install"
      >
        <q-item-section avatar><q-icon name="mdi-cellphone-arrow-down" /></q-item-section>
        <q-item-section>{{ t('nav.install') }}</q-item-section>
      </q-item>
    </template>
    <q-separator class="q-my-sm" />
    <q-item clickable :to="{ name: 'ustawienia' }">
      <q-item-section avatar><q-icon name="mdi-cog" /></q-item-section>
      <q-item-section>{{ t('nav.settings') }}</q-item-section>
    </q-item>
    <q-item v-if="session.isAuthenticated" clickable @click="confirmLogout = true">
      <q-item-section avatar><q-icon name="mdi-logout" /></q-item-section>
      <q-item-section>{{ t('nav.logout') }}</q-item-section>
    </q-item>
    <q-item v-else clickable :to="{ name: 'logowanie' }">
      <q-item-section avatar><q-icon name="mdi-login" /></q-item-section>
      <q-item-section>{{ t('nav.login') }}</q-item-section>
    </q-item>
  </q-list>

  <q-dialog v-model="confirmLogout">
    <q-card>
      <q-card-section>
        <div class="text-h6">{{ t('nav.logoutConfirmTitle') }}</div>
      </q-card-section>
      <q-card-section class="q-pt-none">{{ t('nav.logoutConfirm') }}</q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="confirmLogout = false" />
        <q-btn color="primary" no-caps :label="t('nav.logout')" @click="logout" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
