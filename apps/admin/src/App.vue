<script setup lang="ts">
/**
 * Korzeń panelu: szkielet, nawigacja boczna, przełącznik pielgrzymki
 * widoczny w nagłówku NA KAŻDYM ekranie (E3-03 - nigdy edycja bez kontekstu).
 *
 * Sekcje zależne od kontekstu są nieaktywne, dopóki organizator nie wybierze
 * pielgrzymki; podpowiedź tłumaczy dlaczego (E3-01 § 4).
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

interface NavItem {
  name: string
  label: string
  icon: string
  testid: string
  needsContext: boolean
}

const navItems: NavItem[] = [
  {
    name: 'admin-pilgrimages',
    label: 'nav.pilgrimages',
    icon: 'mdi-flag-variant',
    testid: 'admin-nav-pielgrzymki',
    needsContext: false,
  },
  {
    name: 'admin-participants',
    label: 'nav.participants',
    icon: 'mdi-account-group',
    testid: 'admin-nav-uczestnicy',
    needsContext: true,
  },
  {
    name: 'admin-groups',
    label: 'nav.groups',
    icon: 'mdi-account-multiple-plus',
    testid: 'admin-nav-grupy',
    needsContext: true,
  },
  {
    name: 'admin-songs',
    label: 'nav.songs',
    icon: 'mdi-music-note',
    testid: 'admin-nav-piesni',
    needsContext: true,
  },
  {
    name: 'admin-prayers',
    label: 'nav.prayers',
    icon: 'mdi-book-cross',
    testid: 'admin-nav-modlitwy',
    needsContext: true,
  },
  {
    name: 'admin-plan',
    label: 'nav.plan',
    icon: 'mdi-calendar-clock',
    testid: 'admin-nav-plan',
    needsContext: true,
  },
  {
    name: 'admin-map-points',
    label: 'nav.mapPoints',
    icon: 'mdi-map-marker',
    testid: 'admin-nav-punkty',
    needsContext: true,
  },
  {
    name: 'admin-users',
    label: 'nav.users',
    icon: 'mdi-shield-account',
    testid: 'admin-nav-uzytkownicy',
    needsContext: false,
  },
  {
    name: 'admin-consents',
    label: 'nav.consents',
    icon: 'mdi-file-check',
    testid: 'admin-nav-zgody',
    needsContext: true,
  },
  {
    name: 'admin-data-requests',
    label: 'nav.dataRequests',
    icon: 'mdi-delete-alert',
    testid: 'admin-nav-wnioski',
    needsContext: true,
  },
  {
    name: 'admin-access-log',
    label: 'nav.accessLog',
    icon: 'mdi-history',
    testid: 'admin-nav-log-dostepu',
    needsContext: false,
  },
  {
    name: 'admin-statistics',
    label: 'nav.status',
    icon: 'mdi-heart-pulse',
    testid: 'admin-nav-statystyki',
    needsContext: false,
  },
]

const target = (item: NavItem) => {
  if (item.name === 'admin-participants') {
    return context.activeId
      ? { name: item.name, params: { id: context.activeId } }
      : { name: 'admin-pilgrimages' }
  }
  return { name: item.name }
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
        <q-item
          v-for="item in navItems"
          :key="item.name"
          clickable
          :disable="item.needsContext && !context.hasContext"
          :to="target(item)"
          :data-testid="item.testid"
        >
          <q-item-section avatar><q-icon :name="item.icon" /></q-item-section>
          <q-item-section>{{ t(item.label) }}</q-item-section>
          <q-item-section v-if="item.needsContext && !context.hasContext" side>
            <q-icon name="mdi-lock-outline" size="16px" :aria-label="t('context.required')" />
          </q-item-section>
        </q-item>
        <q-separator class="q-my-sm" />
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

    <router-view />
  </AppShell>
</template>
