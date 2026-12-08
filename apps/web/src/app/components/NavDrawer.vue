<script setup lang="ts">
/**
 * Nawigacja boczna (menu) - ładowana po pierwszym renderze (P-09).
 * QList/QItem są potrzebne dopiero po otwarciu szuflady, więc nie obciążają startu.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const feedback = useFeedbackStore()
/** W APK instalacja PWA nie ma sensu - pozycja tylko w wersji web. */
const inNativeApp = isCordovaApp()

const confirmLogout = ref(false)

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
    <q-item clickable :to="{ name: 'zapis' }" data-testid="nav-signup">
      <q-item-section avatar><q-icon name="mdi-account-outline" /></q-item-section>
      <q-item-section>{{ t('nav.signup') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'moje-konto' }">
      <q-item-section avatar><q-icon name="mdi-account-circle" /></q-item-section>
      <q-item-section>{{ t('nav.profile') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'aktualnosci' }">
      <q-item-section avatar><q-icon name="mdi-bullhorn" /></q-item-section>
      <q-item-section>{{ t('nav.news') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'dokumenty' }">
      <q-item-section avatar><q-icon name="mdi-file-document-outline" /></q-item-section>
      <q-item-section>{{ t('nav.documents') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'nagrania' }" data-testid="nav-recordings">
      <q-item-section avatar><q-icon name="mdi-headphones" /></q-item-section>
      <q-item-section>{{ t('nav.recordings') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'dysk' }" data-testid="nav-drive">
      <q-item-section avatar><q-icon name="mdi-folder-open-outline" /></q-item-section>
      <q-item-section>{{ t('nav.drive') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'tlumacz' }" data-testid="nav-translator">
      <q-item-section avatar><q-icon name="mdi-translate" /></q-item-section>
      <q-item-section>{{ t('nav.translator') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'msza' }" data-testid="nav-live-mass">
      <q-item-section avatar><q-icon name="mdi-church" /></q-item-section>
      <q-item-section>{{ t('nav.liveMass') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'asystent' }" data-testid="nav-assistant">
      <q-item-section avatar><q-icon name="mdi-robot-outline" /></q-item-section>
      <q-item-section>{{ t('nav.assistant') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'zapisane-offline' }">
      <q-item-section avatar><q-icon name="mdi-download" /></q-item-section>
      <q-item-section>{{ t('offline.title') }}</q-item-section>
    </q-item>
    <q-item v-if="!inNativeApp" clickable :to="{ name: 'zainstaluj' }" data-testid="nav-install">
      <q-item-section avatar><q-icon name="mdi-cellphone-arrow-down" /></q-item-section>
      <q-item-section>{{ t('nav.install') }}</q-item-section>
    </q-item>
    <q-item
      v-if="feedback.anonymousEnabled && session.isAuthenticated"
      clickable
      :to="{ name: 'opinia-anonimowa' }"
    >
      <q-item-section avatar><q-icon name="mdi-forum-outline" /></q-item-section>
      <q-item-section>{{ t('nav.feedback') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'kontakt' }">
      <q-item-section avatar><q-icon name="mdi-lifebuoy" /></q-item-section>
      <q-item-section>{{ t('nav.contact') }}</q-item-section>
    </q-item>
    <q-separator class="q-my-sm" />
    <q-item clickable :to="{ name: 'plan' }" data-testid="nav-plan">
      <q-item-section avatar><q-icon name="mdi-calendar-month" /></q-item-section>
      <q-item-section>{{ t('nav.plan') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'modlitwy' }" data-testid="nav-prayers">
      <q-item-section avatar><q-icon name="mdi-book-open-variant" /></q-item-section>
      <q-item-section>{{ t('nav.prayers') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'spiewnik' }" data-testid="nav-songbook">
      <q-item-section avatar><q-icon name="mdi-music-note" /></q-item-section>
      <q-item-section>{{ t('nav.songbook') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'mapa' }" data-testid="nav-map">
      <q-item-section avatar><q-icon name="mdi-map-outline" /></q-item-section>
      <q-item-section>{{ t('nav.map') }}</q-item-section>
    </q-item>
    <q-item clickable :to="{ name: 'chat' }" data-testid="nav-chat">
      <q-item-section avatar><q-icon name="mdi-chat-outline" /></q-item-section>
      <q-item-section>{{ t('nav.chat') }}</q-item-section>
    </q-item>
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
