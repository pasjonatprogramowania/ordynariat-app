<script setup lang="ts">
/** Ekran braku uprawnień - konto zalogowane, ale bez roli `admin` (E3-02). */
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useAdminContextStore } from '@/stores/adminContext'
import { userAppHref } from '@/utils/userAppHref'

const { t } = useI18n()
const router = useRouter()
const session = useAdminSessionStore()
const context = useAdminContextStore()

/** Droga do aplikacji pielgrzyma - osobna aplikacja, zwykły href (nie trasa). */
const userLoginHref = userAppHref()

const logout = () => {
  session.logout()
  context.clear()
  void router.push({ name: 'admin-login' })
}
</script>

<template>
  <div class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 480px">
      <q-banner dense class="bg-warning text-black q-mb-md" data-testid="admin-no-access">
        {{ t('auth.notAdmin') }}. {{ t('auth.notAdminHint') }}
      </q-banner>
      <q-btn color="primary" no-caps :label="t('nav.logout')" @click="logout" />
      <div class="text-center q-mt-md">
        <a :href="userLoginHref" data-testid="admin-no-access-as-user" class="block q-py-sm text-primary">
          {{ t('auth.userLogin') }}
        </a>
      </div>
    </div>
  </div>
</template>
