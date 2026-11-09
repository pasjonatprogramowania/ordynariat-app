<script setup lang="ts">
/**
 * Moje konto - READ-ONLY. Wyświetla wszystkie dane z formularza i z bazy,
 * bez żadnych opcji zapisu.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { formatPhonePl } from '@ordynariat/shared'
import type { Participant } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const session = useSessionStore()

/** Pola z kontraktu (militaryUnit/rank/position) - opcjonalne do czasu wdrożenia przez agenta API. */
type ParticipantView = Participant & {
  militaryUnit?: string
  rank?: string
  position?: string
}

const mySignup = ref<ParticipantView | null>(null)
const groupName = ref('')
const pilgrimageName = ref('')

/** Własny zapis pielgrzyma - jego status i grupa. */
const loadMine = async (): Promise<void> => {
  if (!session.isAuthenticated || !session.userId) return
  await session.refreshUser()
  const repos = await session.loadRepos()
  const result = await repos.participants.getMine(session.userId)
  if (!result.ok) return
  mySignup.value = (result.data[0] ?? null) as ParticipantView | null
  if (!mySignup.value) return
  if (mySignup.value.group) {
    const group = await repos.groups.getById(mySignup.value.group)
    if (group.ok) groupName.value = group.data.name
  }
  const pilgrimage = await repos.pilgrimages.getById(mySignup.value.pilgrimage)
  if (pilgrimage.ok) pilgrimageName.value = pilgrimage.data.name
}

onMounted(() => void loadMine())

const statusLabel = computed(() => {
  const status = mySignup.value?.status
  if (!status) return ''
  return t(`signup.status.${status}`)
})

/** Tak/Nie dla zgód; brak danych z bazy to myślnik (defensywne wyświetlanie). */
const yesNo = (value: boolean | undefined): string => {
  if (value === undefined) return '—'
  return value ? t('account.yes') : t('account.no')
}
</script>

<template>
  <div class="q-layout-padding">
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
            <p v-if="session.user?.name" class="text-body2 text-grey-7">{{ session.user?.email }}</p>
          </div>
        </div>
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md" data-testid="account-signup">
        <p class="text-subtitle2 q-mb-sm">{{ t('account.signupTitle') }}</p>
        <p class="text-body2">
          {{ t('account.pilgrimage') }}: <strong>{{ pilgrimageName || '—' }}</strong>
        </p>
        <p class="text-body2" data-testid="account-signup-status">
          {{ t('account.status') }}: <strong>{{ statusLabel || '—' }}</strong>
        </p>
        <p v-if="groupName" class="text-body2">
          {{ t('account.group') }}: <strong>{{ groupName }}</strong>
        </p>
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md" data-testid="account-contact-card">
        <p class="text-subtitle2 q-mb-sm">{{ t('account.detailsTitle') }}</p>
        <p class="text-body2">
          {{ t('account.name') }}: <strong>{{ `${mySignup.firstName} ${mySignup.lastName}` }}</strong>
        </p>
        <p class="text-body2">
          {{ t('account.email') }}: <strong>{{ mySignup.email ?? '—' }}</strong>
        </p>
        <p class="text-body2">
          {{ t('signup.phone') }}: <strong>{{ formatPhonePl(mySignup.phone) || '—' }}</strong>
        </p>
        <p v-if="mySignup.birthDate" class="text-body2">
          {{ t('account.birthDate') }}: <strong>{{ mySignup.birthDate }}</strong>
        </p>
        <p class="text-body2">
          {{ t('signup.militaryUnit') }}: <strong>{{ mySignup.militaryUnit ?? '—' }}</strong>
        </p>
        <p class="text-body2">
          {{ t('signup.rank') }}: <strong>{{ mySignup.rank ?? '—' }}</strong>
        </p>
        <p class="text-body2">
          {{ t('signup.position') }}: <strong>{{ mySignup.position ?? '—' }}</strong>
        </p>
        <p class="text-body2">
          {{ t('account.consentProcessing') }}: <strong>{{ yesNo(mySignup.consentProcessing) }}</strong>
        </p>
        <p class="text-body2">
          {{ t('account.consentImage') }}: <strong>{{ yesNo(mySignup.consentImage) }}</strong>
        </p>
      </q-card>
    </template>
  </div>
</template>
