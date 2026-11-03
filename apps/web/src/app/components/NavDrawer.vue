<script setup lang="ts">
/**
 * Nawigacja boczna (menu) - ładowana po pierwszym renderze (P-09).
 * QList/QItem są potrzebne dopiero po otwarciu szuflady, więc nie obciążają startu.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { notifyLater } from '@/app/notifyLater'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const feedback = useFeedbackStore()

const confirmLogout = ref(false)

const logout = (): void => {
  confirmLogout.value = false
  session.logout()
  void router.push({ name: 'plan' })
}

/** Kopiuje pełny adres sekcji (z domeną strony) i potwierdza toastem. */
const copyLink = async (name: 'plan' | 'spiewnik' | 'modlitwy' | 'mapa'): Promise<void> => {
  try {
    const href = router.resolve({ name }).href
    await navigator.clipboard.writeText(`${window.location.origin}${href}`)
    notifyLater({ type: 'positive', message: t('nav.linkCopied') })
  } catch {
    notifyLater({ type: 'warning', message: t('nav.linkCopyFailed') })
  }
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
    <q-item clickable :to="{ name: 'zapisane-offline' }">
      <q-item-section avatar><q-icon name="mdi-download" /></q-item-section>
      <q-item-section>{{ t('offline.title') }}</q-item-section>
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
    <q-item-label header>{{ t('nav.copyLinks') }}</q-item-label>
    <q-item clickable data-testid="copy-plan" @click="copyLink('plan')">
      <q-item-section avatar><q-icon name="mdi-content-copy" /></q-item-section>
      <q-item-section>{{ t('nav.copyPlan') }}</q-item-section>
    </q-item>
    <q-item clickable data-testid="copy-songbook" @click="copyLink('spiewnik')">
      <q-item-section avatar><q-icon name="mdi-content-copy" /></q-item-section>
      <q-item-section>{{ t('nav.copySongbook') }}</q-item-section>
    </q-item>
    <q-item clickable data-testid="copy-prayers" @click="copyLink('modlitwy')">
      <q-item-section avatar><q-icon name="mdi-content-copy" /></q-item-section>
      <q-item-section>{{ t('nav.copyPrayers') }}</q-item-section>
    </q-item>
    <q-item clickable data-testid="copy-map" @click="copyLink('mapa')">
      <q-item-section avatar><q-icon name="mdi-content-copy" /></q-item-section>
      <q-item-section>{{ t('nav.copyMap') }}</q-item-section>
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
