<script setup lang="ts">
/**
 * Zapis na pielgrzymkę - formularz wg `signupSchema`, zapis do `participants`
 * przez repozytorium (user = zalogowany, pilgrimage = wybrana, zgody RODO
 * z wersją i datą po stronie API).
 */
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { signupSchema, type SignupInput } from '@ordynariat/shared'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const form = reactive<SignupInput>({
  pilgrimageId: pilgrimage.active?.id ?? '',
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  address: '',
  pesel: '',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
})

const errors = ref<Record<string, string>>({})
const done = ref(false)
const busy = ref(false)

const fieldError = (field: string): string | undefined => errors.value[field]
const enrollmentOpen = computed(() => pilgrimage.active?.enrollmentOpen ?? false)

const submit = async (): Promise<void> => {
  errors.value = {}
  const parsed = signupSchema.safeParse({ ...form, pilgrimageId: pilgrimage.active?.id ?? '' })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.')
      if (!errors.value[key]) errors.value[key] = String(issue.message)
    }
    return
  }
  busy.value = true
  try {
    const result = await session.repos.participants.create({
      pilgrimageId: parsed.data.pilgrimageId,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      birthDate: parsed.data.birthDate,
      pesel: parsed.data.pesel,
      address: parsed.data.address,
      shirtSize: parsed.data.shirtSize,
      healthNotes: parsed.data.healthNotes,
      emergencyContactName: parsed.data.emergencyContactName,
      emergencyContactPhone: parsed.data.emergencyContactPhone,
      consentProcessing: parsed.data.consentProcessing,
      consentHealth: parsed.data.consentHealth,
      consentImage: parsed.data.consentImage,
      consentVersion: '2026-01',
    })
    if (!result.ok) {
      errors.value = { form: result.error.message }
      return
    }
    done.value = true
  } finally {
    busy.value = false
  }
}

const shirtSizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] as const
</script>

<template>
  <q-page padding>
    <div class="q-mx-auto" style="max-width: 640px">
      <q-btn
        flat
        color="accent"
        no-caps
        icon="mdi-arrow-left"
        :label="t('common.back')"
        class="q-mb-sm"
        @click="router.back()"
      />
      <q-banner v-if="done" dense class="bg-positive text-white q-mb-md">{{ t('signup.done') }}</q-banner>
      <q-banner v-else-if="!enrollmentOpen" dense class="bg-warning text-black q-mb-md">
        {{ t('signup.closed') }}
      </q-banner>

      <q-form v-else @submit.prevent="submit">
        <q-banner v-if="errors['form']" dense class="bg-negative text-white q-mb-md">{{
          errors['form']
        }}</q-banner>

        <q-input
          v-model="form.firstName"
          :label="t('signup.firstName')"
          autocomplete="given-name"
          :error-message="fieldError('firstName')"
          :error="!!fieldError('firstName')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.lastName"
          :label="t('signup.lastName')"
          autocomplete="family-name"
          :error-message="fieldError('lastName')"
          :error="!!fieldError('lastName')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.email"
          :label="t('signup.email')"
          type="email"
          inputmode="email"
          autocomplete="email"
          :error-message="fieldError('email')"
          :error="!!fieldError('email')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.phone"
          :label="t('signup.phone')"
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          :error-message="fieldError('phone')"
          :error="!!fieldError('phone')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.birthDate"
          :label="t('signup.birthDate')"
          type="date"
          autocomplete="bday"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.address"
          :label="t('signup.address')"
          autocomplete="street-address"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-if="pilgrimage.active?.collectPesel"
          v-model="form.pesel"
          :label="t('signup.pesel')"
          inputmode="numeric"
          maxlength="11"
          outlined
          class="q-mb-sm"
        />
        <q-select
          v-model="form.shirtSize"
          :options="[...shirtSizes]"
          :label="t('signup.shirtSize')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.healthNotes"
          :label="t('signup.healthNotes')"
          type="textarea"
          rows="2"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.emergencyContactName"
          :label="t('signup.emergencyName')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.emergencyContactPhone"
          :label="t('signup.emergencyPhone')"
          type="tel"
          outlined
          class="q-mb-sm"
        />

        <q-checkbox v-model="form.consentProcessing" :label="t('signup.consentProcessing')" />
        <q-checkbox
          v-model="form.consentHealth"
          :label="t('signup.consentHealth')"
          :error="!!fieldError('consentHealth')"
          :error-message="fieldError('consentHealth')"
        />
        <q-checkbox v-model="form.consentImage" :label="t('signup.consentImage')" />

        <q-btn
          type="submit"
          color="primary"
          no-caps
          size="lg"
          class="full-width q-mt-md"
          :loading="busy"
          :label="t('signup.submit')"
        />
      </q-form>
    </div>
  </q-page>
</template>
