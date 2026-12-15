<script setup lang="ts">
/**
 * Korzeń panelu: szkielet, nawigacja boczna, przełącznik pielgrzymki
 * widoczny w nagłówku NA KAŻDYM ekranie (E3-03 - nigdy edycja bez kontekstu).
 */
import { computed, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import {
  closeTopQuasarOverlay,
  exitCordovaApp,
  installCordovaBackButton,
} from '@ordynariat/shared/cordova/backButton'
import AppShell from '@ordynariat/ui/AppShell.vue'
import ContextBar from '@/features/context/components/ContextBar.vue'
import ContextGuardBanner from '@/features/context/components/ContextGuardBanner.vue'
import ViewModeToggle from '@/components/ViewModeToggle.vue'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useAdminChatStore } from '@/stores/chat'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { type AppFeaturePath, userAppFeatureHref } from '@/utils/userAppHref'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useAdminSessionStore()
const context = useAdminContextStore()
const chat = useAdminChatStore()
const viewMode = useAdminViewModeStore()
const drawerOpen = ref(false)
let disposeBackButton: (() => void) | null = null
let disposeStorageSync: (() => void) | null = null

const title = computed(() => {
  const key = route.meta.titleKey
  return typeof key === 'string' ? t(key) : t('common.appTitle')
})

watchEffect(() => {
  document.title = `${title.value} - ${t('common.appTitle')}`
})

const onLoginScreen = computed(() => route.name === 'admin-login' || route.name === 'admin-otp')

const showViewModeToggle = computed(
  () =>
    session.isAuthenticated && session.isStaff && !onLoginScreen.value && route.name !== 'admin-no-access',
)

const participantsTarget = computed(() =>
  context.activeId
    ? { name: 'admin-participants', params: { id: context.activeId } }
    : { name: 'admin-pilgrimages' },
)

const logout = () => {
  drawerOpen.value = false
  session.logout()
  context.clear()
  chat.stopRealtime()
  chat.resetState()
  void router.replace({ name: 'admin-login' })
}

const openAppFeature = (feature: AppFeaturePath) => {
  drawerOpen.value = false
  session.handoffToWeb(context.activeId)
  window.location.assign(userAppFeatureHref(feature))
}

const verifySessionIfExpired = () => {
  if (!session.isAuthenticated) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const exp = session.expiresAt ? Date.parse(session.expiresAt) : Number.NaN
  if (Number.isFinite(exp) && exp <= Date.now()) {
    void session.refresh()
  }
}

watch(
  () => session.isAuthenticated,
  (authenticated, prev) => {
    if (authenticated) {
      verifySessionIfExpired()
      void context.load()
      return
    }
    if (prev) {
      drawerOpen.value = false
      context.clear()
      chat.stopRealtime()
      chat.resetState()
      if (route.meta.requiresAuth !== false && route.name !== 'admin-login' && route.name !== 'admin-otp') {
        void router.replace({ name: 'admin-login' })
      }
    }
  },
  { immediate: true },
)

// Powrót do panelu po pracy na innym urządzeniu - lista pielgrzymek bez reloadu strony.
useRefreshOnResume(() => {
  verifySessionIfExpired()
  return context.load()
})

onMounted(() => {
  disposeStorageSync = viewMode.installStorageSync()
  disposeBackButton = installCordovaBackButton({
    closeTopOverlay: () => {
      if (drawerOpen.value) {
        drawerOpen.value = false
        return true
      }
      return closeTopQuasarOverlay()
    },
    canGoBack: () => Boolean(router.options.history.state.back),
    goBack: () => router.back(),
    exitApp: exitCordovaApp,
  })
})

onUnmounted(() => {
  disposeBackButton?.()
  disposeStorageSync?.()
})
</script>

<template>
  <AppShell v-model:drawer-open="drawerOpen" :title="title" data-testid="admin-shell">
    <template #actions>
      <ViewModeToggle
        v-if="showViewModeToggle"
        :model-value="viewMode.mode"
        @update:model-value="viewMode.setMode"
      />
    </template>
    <template #drawer>
      <ContextBar v-if="session.isAuthenticated" />
      <q-list tag="nav" role="navigation" :aria-label="t('common.menu')">
        <q-item
          v-if="session.isAuthenticated && session.isStaff"
          clickable
          :to="{ name: 'admin-pilgrimages' }"
          data-testid="admin-nav-pielgrzymki"
        >
          <q-item-section avatar><q-icon name="mdi-flag-variant" /></q-item-section>
          <q-item-section>{{ t('nav.pilgrimages') }}</q-item-section>
        </q-item>
        <q-item
          clickable
          :to="participantsTarget"
          :disable="!context.hasContext"
          data-testid="admin-nav-uczestnicy"
        >
          <q-item-section avatar><q-icon name="mdi-account-group" /></q-item-section>
          <q-item-section>{{ t('nav.participants') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-groups' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-grupy"
        >
          <q-item-section avatar><q-icon name="mdi-account-multiple-outline" /></q-item-section>
          <q-item-section>{{ t('nav.groups') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-chat' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-chat"
        >
          <q-item-section avatar><q-icon name="mdi-chat-outline" /></q-item-section>
          <q-item-section>{{ t('nav.chat') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-contacts' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-kontakt"
        >
          <q-item-section avatar><q-icon name="mdi-card-account-phone-outline" /></q-item-section>
          <q-item-section>{{ t('nav.contacts') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-signup' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-zapisy"
        >
          <q-item-section avatar><q-icon name="mdi-account-plus-outline" /></q-item-section>
          <q-item-section>{{ t('nav.signup') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>

        <q-separator class="q-my-sm" />
        <q-item-label header>{{ t('nav.content') }}</q-item-label>

        <q-item
          clickable
          :to="{ name: 'admin-songs' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-piesni"
        >
          <q-item-section avatar><q-icon name="mdi-music-note" /></q-item-section>
          <q-item-section>{{ t('nav.songs') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-prayers' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-modlitwy"
        >
          <q-item-section avatar><q-icon name="mdi-book-open-variant" /></q-item-section>
          <q-item-section>{{ t('nav.prayers') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-plan' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-plan"
        >
          <q-item-section avatar><q-icon name="mdi-calendar-month" /></q-item-section>
          <q-item-section>{{ t('nav.plan') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-map-points' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-punkty"
        >
          <q-item-section avatar><q-icon name="mdi-map-marker-outline" /></q-item-section>
          <q-item-section>{{ t('nav.mapPoints') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-news' }"
          :disable="!context.hasContext"
          data-testid="admin-nav-aktualnosci"
        >
          <q-item-section avatar><q-icon name="mdi-bullhorn-outline" /></q-item-section>
          <q-item-section>{{ t('nav.news') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-documents' }"
          :disable="!context.hasContext"
          data-testid="admin-documents"
        >
          <q-item-section avatar><q-icon name="mdi-file-document-outline" /></q-item-section>
          <q-item-section>{{ t('nav.documents') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-recordings' }"
          :disable="!context.hasContext"
          data-testid="admin-recordings"
        >
          <q-item-section avatar><q-icon name="mdi-headphones" /></q-item-section>
          <q-item-section>{{ t('nav.recordings') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>
        <q-item
          clickable
          :to="{ name: 'admin-drive-links' }"
          :disable="!context.hasContext"
          data-testid="admin-drive-links"
        >
          <q-item-section avatar><q-icon name="mdi-folder-open-outline" /></q-item-section>
          <q-item-section>{{ t('nav.driveLinks') }}</q-item-section>
          <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
        </q-item>

        <q-separator class="q-my-sm" />
        <q-item-label header>{{ t('nav.features') }}</q-item-label>
        <q-item clickable data-testid="admin-nav-funkcje-msza" @click="openAppFeature('msza')">
          <q-item-section avatar><q-icon name="mdi-microphone-outline" /></q-item-section>
          <q-item-section>{{ t('nav.featMsza') }}</q-item-section>
        </q-item>
        <q-item clickable data-testid="admin-nav-funkcje-tlumacz" @click="openAppFeature('tlumacz')">
          <q-item-section avatar><q-icon name="mdi-translate" /></q-item-section>
          <q-item-section>{{ t('nav.featTlumacz') }}</q-item-section>
        </q-item>
        <q-item clickable data-testid="admin-nav-funkcje-asystent" @click="openAppFeature('asystent')">
          <q-item-section avatar><q-icon name="mdi-robot-outline" /></q-item-section>
          <q-item-section>{{ t('nav.featAsystent') }}</q-item-section>
        </q-item>
        <template v-if="session.isAuthenticated && session.isStaff">
          <q-separator class="q-my-sm" />

          <q-item clickable :to="{ name: 'admin-users' }" data-testid="admin-nav-uzytkownicy">
            <q-item-section avatar><q-icon name="mdi-account-cog-outline" /></q-item-section>
            <q-item-section>{{ t('nav.users') }}</q-item-section>
          </q-item>
          <q-item clickable :to="{ name: 'admin-access-log' }" data-testid="admin-nav-log-dostepu">
            <q-item-section avatar><q-icon name="mdi-file-document-multiple-outline" /></q-item-section>
            <q-item-section>{{ t('nav.accessLog') }}</q-item-section>
          </q-item>
          <q-item clickable :to="{ name: 'admin-staff-login-code' }" data-testid="admin-nav-kod-logowania">
            <q-item-section avatar><q-icon name="mdi-key-variant" /></q-item-section>
            <q-item-section>{{ t('nav.loginCode') }}</q-item-section>
          </q-item>
          <q-item clickable :to="{ name: 'admin-consents' }" data-testid="admin-nav-zgody">
            <q-item-section avatar><q-icon name="mdi-check-decagram-outline" /></q-item-section>
            <q-item-section>{{ t('nav.consents') }}</q-item-section>
            <q-tooltip v-if="!context.hasContext">{{ t('context.required') }}</q-tooltip>
          </q-item>
          <q-item
            v-if="session.isAdmin"
            clickable
            :to="{ name: 'admin-feedback' }"
            data-testid="admin-nav-opinie"
          >
            <q-item-section avatar><q-icon name="mdi-comment-text-outline" /></q-item-section>
            <q-item-section>{{ t('nav.feedback') }}</q-item-section>
          </q-item>
          <q-item clickable :to="{ name: 'admin-statistics' }" data-testid="admin-nav-status">
            <q-item-section avatar><q-icon name="mdi-server-network" /></q-item-section>
            <q-item-section>{{ t('nav.status') }}</q-item-section>
          </q-item>
        </template>

        <q-separator class="q-my-sm" />

        <q-item clickable :to="{ name: 'admin-account' }" data-testid="admin-nav-konto">
          <q-item-section avatar><q-icon name="mdi-account-circle-outline" /></q-item-section>
          <q-item-section>{{ t('nav.account') }}</q-item-section>
        </q-item>
        <q-item clickable :to="{ name: 'admin-settings' }" data-testid="admin-nav-settings">
          <q-item-section avatar><q-icon name="mdi-cog-outline" /></q-item-section>
          <q-item-section>{{ t('nav.settings') }}</q-item-section>
        </q-item>
        <q-item v-if="session.isAuthenticated" clickable data-testid="admin-logout" @click="logout">
          <q-item-section avatar><q-icon name="mdi-logout" /></q-item-section>
          <q-item-section>{{ t('nav.logout') }}</q-item-section>
        </q-item>
        <q-item v-else-if="!onLoginScreen" clickable :to="{ name: 'admin-login' }">
          <q-item-section avatar><q-icon name="mdi-login" /></q-item-section>
          <q-item-section>{{ t('nav.login') }}</q-item-section>
        </q-item>
      </q-list>
    </template>

    <ContextGuardBanner v-if="session.isAuthenticated && !context.hasContext && !onLoginScreen" />
    <!-- Zmiana kontekstu montuje widok od nowa: żadne dane A nie zostają na ekranie B (PR-03). -->
    <router-view :key="context.activeId" />
  </AppShell>
</template>
