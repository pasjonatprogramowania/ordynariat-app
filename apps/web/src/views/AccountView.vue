<script setup lang="ts">
/** Moje konto - dane z API: użytkownik i jego zapis (status, grupa). Bez mocków. */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { notifyLater } from '@/app/notifyLater'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import type { Participant, ParticipantEdit } from '@ordynariat/shared'
import AccountPrivacyCard from '@/features/account/components/AccountPrivacyCard.vue'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const session = useSessionStore()

const mySignup = ref<Participant | null>(null)
const groupName = ref('')
const edit = reactive({
  phone: '',
  shirtSize: '' as string,
  emergencyContactName: '',
  emergencyContactPhone: '',
})
const savingContact = ref(false)
const savingProfile = ref(false)
const signupLoaded = ref(false)
const contactError = ref('')
const profile = reactive({ name: session.user?.name ?? '', phone: session.user?.phone ?? '' })
const shirtSizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']

/** Formularz startuje z zapisanego rekordu, nie z pustych pól (PR-04). */
const fillContact = (participant: Participant): void => {
  edit.phone = participant.phone ?? ''
  edit.shirtSize = participant.shirtSize ?? ''
  edit.emergencyContactName = participant.emergencyContactName ?? ''
  edit.emergencyContactPhone = participant.emergencyContactPhone ?? ''
}

const saveProfile = async (): Promise<void> => {
  savingProfile.value = true
  try {
    const result = await session.saveProfile({ name: profile.name, phone: profile.phone })
    notifyLater({
      type: result.ok ? 'positive' : 'negative',
      message: result.ok ? t('account.profileSaved') : result.error.message,
    })
  } finally {
    savingProfile.value = false
  }
}

watch(
  () => session.user,
  (user) => {
    if (!user) return
    profile.name = user.name ?? ''
    profile.phone = user.phone ?? ''
  },
)

/** Własny zapis pielgrzyma - jego status i grupa (F-11). */
const loadMine = async (): Promise<void> => {
  if (!session.isAuthenticated || !session.userId) return
  try {
    await session.refreshUser()
    const repos = await session.loadRepos()
    const result = await repos.participants.getMine(session.userId)
    if (result.ok) {
      mySignup.value = result.data[0] ?? null
      if (mySignup.value) fillContact(mySignup.value)
      if (mySignup.value?.group) {
        const group = await repos.groups.getById(mySignup.value.group)
        if (group.ok) groupName.value = group.data.name
      }
    }
  } finally {
    signupLoaded.value = true
  }
}

/** Wysyła wyłącznie pola zmienione względem rekordu - puste nie kasuje reszty. */
const contactPatch = (participant: Participant): ParticipantEdit => {
  const patch: ParticipantEdit = {}
  if (edit.phone !== (participant.phone ?? '')) patch.phone = edit.phone
  if (edit.shirtSize !== (participant.shirtSize ?? '')) {
    patch.shirtSize = (edit.shirtSize || null) as Participant['shirtSize']
  }
  if (edit.emergencyContactName !== (participant.emergencyContactName ?? '')) {
    patch.emergencyContactName = edit.emergencyContactName
  }
  if (edit.emergencyContactPhone !== (participant.emergencyContactPhone ?? '')) {
    patch.emergencyContactPhone = edit.emergencyContactPhone
  }
  return patch
}

const saveContact = async (): Promise<void> => {
  if (!mySignup.value) return
  const patch = contactPatch(mySignup.value)
  if (!Object.keys(patch).length) {
    notifyLater({ type: 'positive', message: t('account.saved') })
    return
  }
  savingContact.value = true
  contactError.value = ''
  try {
    const repos = await session.loadRepos()
    const result = await repos.participants.update(mySignup.value.id, patch)
    if (!result.ok) {
      contactError.value = result.error.message
      notifyLater({ type: 'negative', message: result.error.message })
      return
    }
    mySignup.value = result.data
    fillContact(result.data)
    notifyLater({ type: 'positive', message: t('account.saved') })
  } finally {
    savingContact.value = false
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

      <q-card
        v-if="session.isAuthenticated"
        flat
        bordered
        class="q-pa-md q-mb-md"
        data-testid="account-profile-card"
      >
        <p class="text-subtitle2 q-mb-sm">{{ t('account.profileTitle') }}</p>
        <q-input
          v-model="profile.name"
          name="profile-name"
          autocomplete="name"
          :label="t('account.profileName')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="profile.phone"
          name="phone"
          autocomplete="tel"
          :label="t('signup.phone')"
          type="tel"
          outlined
          class="q-mb-sm"
        />
        <q-btn
          color="primary"
          no-caps
          icon="mdi-content-save"
          class="q-btn--action"
          :loading="savingProfile"
          :label="t('common.save')"
          @click="saveProfile"
        />
      </q-card>

      <q-card
        v-if="!mySignup && signupLoaded"
        flat
        bordered
        class="q-pa-md q-mb-md"
        data-testid="account-signup-cta"
      >
        <p class="text-body2 q-mb-sm">{{ t('account.noSignup') }}</p>
        <q-btn
          color="primary"
          no-caps
          icon="mdi-account-outline"
          :label="t('account.signupCta')"
          :to="{ name: 'zapis' }"
          data-testid="account-signup-link"
        />
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md" data-testid="account-signup">
        <p class="text-body2" data-testid="account-signup-status">
          {{ t('account.status') }}: <strong>{{ statusLabel }}</strong>
        </p>
        <p v-if="groupName" class="text-body2">
          {{ t('account.group') }}: <strong>{{ groupName }}</strong>
        </p>
      </q-card>

      <q-card v-if="mySignup" flat bordered class="q-pa-md q-mb-md" data-testid="account-contact-card">
        <p class="text-subtitle2 q-mb-sm">{{ t('account.editTitle') }}</p>
        <q-banner v-if="contactError" dense class="bg-negative text-white q-mb-sm" role="alert">
          {{ contactError }}
        </q-banner>
        <p
          v-if="!mySignup.status || mySignup.status !== 'cancelled'"
          class="text-caption text-grey-8 q-mb-sm"
        >
          {{ t('account.editHint') }}
        </p>
        <q-input
          v-model="edit.phone"
          name="phone"
          autocomplete="tel"
          :label="t('signup.phone')"
          type="tel"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-select
          v-model="edit.shirtSize"
          name="shirt-size"
          :options="shirtSizes"
          :label="t('signup.shirtSize')"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-input
          v-model="edit.emergencyContactName"
          name="emergency-contact-name"
          :label="t('signup.emergencyName')"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-input
          v-model="edit.emergencyContactPhone"
          name="emergency-contact-phone"
          :label="t('signup.emergencyPhone')"
          type="tel"
          outlined
          dense
          class="q-mb-sm"
        />
        <q-btn
          color="primary"
          no-caps
          :loading="savingContact"
          :label="t('common.save')"
          data-testid="account-save-contact"
          @click="saveContact"
        />
      </q-card>

      <AccountPrivacyCard
        :participant="mySignup"
        :email="session.user?.email ?? ''"
        :marketing="session.user?.consentMarketing === true"
        @changed="loadMine"
        @deleted="mySignup = null"
      />
    </template>
  </div>
</template>
