<script setup lang="ts">
/**
 * Nawigacja boczna (menu) - ładowana po pierwszym renderze (P-09).
 * QList/QItem są potrzebne dopiero po otwarciu szuflady, więc nie obciążają startu.
 */
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const feedback = useFeedbackStore()

const logout = (): void => {
  session.logout()
  void router.push({ name: 'plan' })
}
</script>

<template>
  <q-list data-testid="nav-drawer">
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
    <q-item clickable :to="{ name: 'ustawienia' }">
      <q-item-section avatar><q-icon name="mdi-cog" /></q-item-section>
      <q-item-section>{{ t('nav.settings') }}</q-item-section>
    </q-item>
    <q-item v-if="session.isAuthenticated" clickable @click="logout">
      <q-item-section avatar><q-icon name="mdi-logout" /></q-item-section>
      <q-item-section>{{ t('nav.logout') }}</q-item-section>
    </q-item>
    <q-item v-else clickable :to="{ name: 'logowanie' }">
      <q-item-section avatar><q-icon name="mdi-login" /></q-item-section>
      <q-item-section>{{ t('nav.login') }}</q-item-section>
    </q-item>
  </q-list>
</template>
