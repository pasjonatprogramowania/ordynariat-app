<script setup lang="ts">
/**
 * Moje konto administratora - odpowiednik zakładki „Konto" u pielgrzyma.
 * Zmienia imię i telefon (`auth.updateProfile`). E-mail służy do logowania kodem
 * i jest tylko do odczytu - zmiana adresu idzie przez Użytkowników.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'

const { t } = useI18n()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()

const name = ref('')
const phone = ref('')
const busy = ref(false)
const error = ref('')
const nameError = ref('')

const readOnly = computed(() => viewMode.isPreview || !session.canEdit)

/** Dane formularza wczytują się przy zmianie konta; ponowne wczytanie sesji tego samego konta nie kasuje wpisanego imienia. */
watch(
  () => session.user?.id,
  () => {
    name.value = session.user?.name ?? ''
    phone.value = session.user?.phone ?? ''
  },
  { immediate: true },
)

const save = async (): Promise<void> => {
  const trimmedName = name.value.trim()
  nameError.value = trimmedName ? '' : t('accountAdmin.nameRequired')
  if (!trimmedName) return

  busy.value = true
  error.value = ''
  try {
    const result = await adminRepos.auth.updateProfile({
      name: trimmedName,
      phone: phone.value.trim(),
    })
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    session.updateUser({ name: result.data.name, phone: result.data.phone })
    Notify.create({ type: 'positive', message: t('accountAdmin.saved') })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-account">
    <div class="text-h6 q-mb-sm">{{ t('accountAdmin.title') }}</div>
    <p class="text-body2 q-mb-md">{{ t('accountAdmin.hint') }}</p>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
    </q-banner>

    <div class="account-form">
      <div class="account-email">
        <div class="text-caption">{{ t('accountAdmin.email') }}</div>
        <div data-testid="admin-account-email">{{ session.user?.email ?? '—' }}</div>
      </div>

      <q-input
        v-model="name"
        :readonly="readOnly"
        :label="t('accountAdmin.name')"
        :error="Boolean(nameError)"
        :error-message="nameError"
        outlined
        stack-label
        data-testid="admin-account-name"
      />
      <q-input
        v-model="phone"
        :readonly="readOnly"
        type="tel"
        inputmode="tel"
        autocomplete="tel"
        :label="t('accountAdmin.phone')"
        outlined
        stack-label
        data-testid="admin-account-phone"
      />
    </div>

    <div v-if="!readOnly" class="account-actions q-mt-md">
      <q-btn
        color="primary"
        no-caps
        class="full-width account-touch"
        :label="t('common.save')"
        :loading="busy"
        data-testid="admin-account-save"
        @click="save"
      />
    </div>
  </div>
</template>

<style scoped>
/* Cel dotyku 44x44 px (AGENTS § 14.1). */
.account-touch {
  min-height: 44px;
}

.account-form {
  display: grid;
  gap: 12px;
}

.account-email {
  overflow-wrap: anywhere;
}

.account-actions {
  position: sticky;
  bottom: 0;
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
