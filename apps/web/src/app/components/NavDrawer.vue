<script setup lang="ts">
/**
 * Nawigacja boczna (menu) - ładowana po pierwszym renderze (P-09).
 * QList/QItem są potrzebne dopiero po otwarciu szuflady, więc nie obciążają startu.
 * Pozycje czyta z rejestru `navTabs` (issue #365), tak jak pasek i ustawienia.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useMenuTabsStore } from '@/stores/menuTabs'
import { useSessionStore } from '@/stores/session'
import { adminPanelHref } from '@/utils/postLoginRedirect'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const menu = useMenuTabsStore()
/** W APK instalacja PWA nie ma sensu - pozycja tylko w wersji web (poza rejestrem paska). */
const inNativeApp = isCordovaApp()

const confirmLogout = ref(false)

/**
 * Dwie sekcje oddzielone separatorem; kolejność i ukrycia z ustawień menu (ADR-0074).
 * Separator tylko między sekcjami, które coś pokazują: ukrycia mogą opróżnić sekcję.
 */
const sections = computed(() => {
  let previousRendered = false
  return menu.drawerSections.map((section) => {
    const renders = section.tabs.length > 0 || (section.key === 'general' && !inNativeApp)
    const showSeparator = previousRendered && renders
    previousRendered = previousRendered || renders
    return { ...section, showSeparator }
  })
})

const openAdminPanel = (): void => {
  session.handoffToAdmin()
  window.location.assign(adminPanelHref())
}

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
    <template v-for="section in sections" :key="section.key">
      <q-separator v-if="section.showSeparator" class="q-my-sm" />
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
    <q-item
      v-if="session.isAuthenticated && session.isStaff"
      clickable
      data-testid="nav-admin-panel"
      @click="openAdminPanel"
    >
      <q-item-section avatar><q-icon name="mdi-cog-outline" /></q-item-section>
      <q-item-section>{{ t('nav.adminPanel') }}</q-item-section>
    </q-item>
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
