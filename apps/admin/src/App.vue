<script setup lang="ts">
/**
 * Korzeń panelu: szkielet, nawigacja boczna, przełącznik pielgrzymki
 * widoczny w nagłówku NA KAŻDYM ekranie (E3-03 - nigdy edycja bez kontekstu).
 */
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppShell from '@ordynariat/ui/AppShell.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const title = computed(() => {
  const key = route.meta.titleKey
  return typeof key === 'string' ? t(key) : t('common.appTitle')
})

const onLoginScreen = computed(() => route.name === 'admin-login' || route.name === 'admin-otp')

const logout = () => {
  session.logout()
  context.clear()
  void router.push({ name: 'admin-login' })
}

onMounted(() => {
  if (session.isAuthenticated) void context.load()
})
</script>

<template>
  <AppShell :title="title" data-testid="admin-shell">
    <template #actions>
      <q-select
        v-if="session.isAuthenticated"
        :model-value="context.activeId"
        :options="context.available.map((p) => ({ label: p.name, value: p.id }))"
        emit-value
        map-options
        dense
        borderless
        data-testid="admin-context-change"
        :aria-label="t('context.choose')"
        style="max-width: 240px"
        @update:model-value="(id) => context.select(String(id))"
      >
        <template #selected>
          <span data-testid="admin-context-label">
            {{ context.active?.name ?? t('context.missing') }}
          </span>
        </template>
      </q-select>
    </template>

    <template #drawer>
      <q-list>
        <q-item clickable :to="{ name: 'admin-pilgrimages' }" data-testid="admin-nav-pielgrzymki">
          <q-item-section avatar><q-icon name="mdi-flag-variant" /></q-item-section>
          <q-item-section>{{ t('nav.pilgrimages') }}</q-item-section>
        </q-item>
        <q-item
          clickable
          :to="
            context.activeId
              ? { name: 'admin-participants', params: { id: context.activeId } }
              : { name: 'admin-pilgrimages' }
          "
          data-testid="admin-nav-uczestnicy"
        >
          <q-item-section avatar><q-icon name="mdi-account-group" /></q-item-section>
          <q-item-section>{{ t('nav.participants') }}</q-item-section>
        </q-item>
        <q-item clickable :to="{ name: 'admin-gdpr' }" data-testid="admin-nav-rodo">
          <q-item-section avatar><q-icon name="mdi-shield-account" /></q-item-section>
          <q-item-section>{{ t('nav.gdpr') }}</q-item-section>
        </q-item>
        <q-separator class="q-my-sm" />
        <q-item v-if="session.isAuthenticated" clickable @click="logout">
          <q-item-section avatar><q-icon name="mdi-logout" /></q-item-section>
          <q-item-section>{{ t('nav.logout') }}</q-item-section>
        </q-item>
        <q-item v-else-if="!onLoginScreen" clickable :to="{ name: 'admin-login' }">
          <q-item-section avatar><q-icon name="mdi-login" /></q-item-section>
          <q-item-section>{{ t('nav.login') }}</q-item-section>
        </q-item>
      </q-list>
    </template>

    <router-view />
  </AppShell>
</template>
