<script setup lang="ts">
/** Moje konto - dane z API: użytkownik i jego zapis (status, grupa). Bez mocków. */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import type { Participant } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const session = useSessionStore()

const mySignup = ref<Participant | null>(null)
const groupName = ref('')

/** Własny zapis pielgrzyma - jego status i grupa (F-11). */
const loadMine = async (): Promise<void> => {
  if (!session.isAuthenticated || !session.userId) return
  await session.refreshUser()
  const result = await session.repos.participants.getMine(session.userId)
  if (result.ok) {
    mySignup.value = result.data[0] ?? null
    if (mySignup.value?.group) {
      const group = await session.repos.groups.getById(mySignup.value.group)
      if (group.ok) groupName.value = group.data.name
    }
  }
}

onMounted(() => void loadMine())

const statusLabel = computed(() => {
  const status = mySignup.value?.status
  if (!status) return ''
  return t(`signup.status.${status}`)
})
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('account.title') }}</h1>

    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('account.notLoggedIn')"
      :action-label="t('account.loginCta')"
      @action="$router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <q-card flat bordered class="q-pa-md q-mb-md">
        <div class="row items-center q-gutter-md">
          <q-icon name="mdi-account-circle" color="primary" size="40px" />
          <div>
            <p class="text-body1 text-weight-bold">{{ session.user?.name ?? session.user?.email }}</p>
            <p class="text-body2 text-grey-7">{{ session.user?.email }}</p>
          </div>
        </div>
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md">
        <p class="text-body2">
          {{ t('account.status') }}: <strong>{{ statusLabel }}</strong>
        </p>
        <p v-if="groupName" class="text-body2">
          {{ t('account.group') }}: <strong>{{ groupName }}</strong>
        </p>
      </q-card>

      <div class="row q-gutter-sm">
        <q-btn color="primary" no-caps :label="t('nav.signup')" :to="{ name: 'zapis' }" />
        <q-btn flat color="negative" no-caps :label="t('nav.logout')" @click="session.logout()" />
      </div>
    </template>
  </q-page>
</template>
