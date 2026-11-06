<script setup lang="ts">
/**
 * Zapis na pielgrzymkę - formularz wg `signupSchema`, zapis do `participants`
 * przez repozytorium (user = zalogowany, pilgrimage = wybrana, zgody RODO
 * z wersją i datą po stronie API).
 */
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CONSENT_TEXTS, CONSENT_VERSION, signupSchema, type SignupInput } from '@ordynariat/shared'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'
import { writeQueue } from '@/app/queue'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import ConsentCheckbox from '@/features/registration/components/ConsentCheckbox.vue'

const { t } = useI18n()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const updatePrompt = useUpdatePrompt()

type SignupForm = Omit<SignupInput, 'consentProcessing'> & { consentProcessing: boolean }

const form = reactive<SignupForm>({
  pilgrimageId: pilgrimage.active?.id ?? '',
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  consentProcessing: false,
  consentHealth: false,
  consentImage: false,
})

const errors = ref<Record<string, string>>({})
const done = ref(false)
const queued = ref(false)
const busy = ref(false)

const fieldError = (field: string): string | undefined => errors.value[field]
const enrollmentOpen = computed(() => pilgrimage.active?.enrollmentOpen ?? false)

const newIdempotencyKey = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

/** Szkic w sessionStorage przeżywa przeładowanie przy aktualizacji (P-05, F-10). */
const DRAFT_KEY = 'ordynariat:signup:draft'
const saveDraft = (): void => {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form))
  } catch {
    /* tryb prywatny - szkic tylko w pamięci */
  }
}
const clearDraft = (): void => {
  try {
    sessionStorage.removeItem(DRAFT_KEY)
  } catch {
    /* ignore */
  }
}

// „Odśwież" w pasku aktualizacji nie może zgubić wypełnionego formularza (P-05).
const initialForm = JSON.stringify(form)
let unregisterDirtyGuard: (() => void) | null = null
watch(form, saveDraft, { deep: true })
onMounted(() => {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    if (raw) Object.assign(form, JSON.parse(raw))
  } catch {
    /* uszkodzony szkic ignorujemy */
  }
  unregisterDirtyGuard = updatePrompt.registerDirtyGuard(() => JSON.stringify(form) !== initialForm)
})
onUnmounted(() => unregisterDirtyGuard?.())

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
  const input = {
    ...parsed.data,
    consentVersion: CONSENT_VERSION,
  }
  const idempotencyKey = newIdempotencyKey()

  try {
    // Bez sieci nie ma po co czekać na timeout - od razu do kolejki.
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await writeQueue.enqueue({ kind: 'registration.submit', payload: input, idempotencyKey })
      queued.value = true
      clearDraft()
      return
    }

    const repos = await session.loadRepos()
    const result = await repos.participants.create(input, {
      headers: { 'X-Idempotency-Key': idempotencyKey },
    })
    if (result.ok) {
      done.value = true
      clearDraft()
      return
    }
    if (result.error.retryable) {
      await writeQueue.enqueue({ kind: 'registration.submit', payload: input, idempotencyKey })
      queued.value = true
      clearDraft()
      return
    }
    errors.value = { form: result.error.message }
  } catch (error) {
    errors.value = {
      form: error instanceof Error ? error.message : t('signup.error'),
    }
  } finally {
    busy.value = false
  }
}

const shirtSizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] as const
</script>

<template>
  <div class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 640px">
      <q-banner v-if="done" dense class="bg-positive text-white q-mb-md" data-testid="signup-done">{{
        t('signup.done')
      }}</q-banner>
      <q-banner v-else-if="queued" dense class="bg-info text-white q-mb-md" data-testid="signup-queued">
        {{ t('signup.queued') }}
      </q-banner>
      <q-banner v-else-if="!enrollmentOpen" dense class="bg-warning text-black q-mb-md">
        {{ t('signup.closed') }}
      </q-banner>

      <q-form v-else data-testid="registration-form" @submit.prevent="submit">
        <q-banner v-if="errors['form']" dense class="bg-negative text-white q-mb-md">{{
          errors['form']
        }}</q-banner>

        <q-input
          v-model="form.firstName"
          name="first-name"
          autocomplete="given-name"
          :label="t('signup.firstName')"
          :error-message="fieldError('firstName')"
          :error="!!fieldError('firstName')"
          outlined
          class="q-mb-sm"
          data-testid="signup-first-name"
        />
        <q-input
          v-model="form.lastName"
          name="last-name"
          autocomplete="family-name"
          :label="t('signup.lastName')"
          :error-message="fieldError('lastName')"
          :error="!!fieldError('lastName')"
          outlined
          class="q-mb-sm"
          data-testid="signup-last-name"
        />
        <q-input
          v-model="form.email"
          name="email"
          autocomplete="email"
          :label="t('signup.email')"
          type="email"
          :error-message="fieldError('email')"
          :error="!!fieldError('email')"
          outlined
          class="q-mb-sm"
          data-testid="signup-email"
        />
        <q-input
          v-model="form.phone"
          name="phone"
          autocomplete="tel"
          :label="t('signup.phone')"
          type="tel"
          :error-message="fieldError('phone')"
          :error="!!fieldError('phone')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.birthDate"
          name="birth-date"
          autocomplete="bday"
          :label="t('signup.birthDate')"
          type="date"
          outlined
          class="q-mb-sm"
        />
        <q-select
          v-model="form.shirtSize"
          name="shirt-size"
          :options="[...shirtSizes]"
          :label="t('signup.shirtSize')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.healthNotes"
          name="health-notes"
          :label="t('signup.healthNotes')"
          :error-message="fieldError('consentHealth')"
          :error="!!fieldError('consentHealth')"
          type="textarea"
          rows="2"
          outlined
          class="q-mb-sm"
          data-testid="signup-health-notes"
        />
        <q-input
          v-model="form.emergencyContactName"
          name="emergency-contact-name"
          :label="t('signup.emergencyName')"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.emergencyContactPhone"
          name="emergency-contact-phone"
          :label="t('signup.emergencyPhone')"
          type="tel"
          outlined
          class="q-mb-sm"
        />

        <ConsentCheckbox
          v-model="form.consentProcessing"
          :label="t('signup.consentProcessing')"
          :description="CONSENT_TEXTS.processing.body"
          :policy-url="pilgrimage.active?.privacyPolicyUrl"
          :error="fieldError('consentProcessing')"
          testid="consent-processing"
          required
        />
        <ConsentCheckbox
          v-if="form.healthNotes"
          v-model="form.consentHealth"
          :label="t('signup.consentHealth')"
          :description="CONSENT_TEXTS.health.body"
          :policy-url="pilgrimage.active?.privacyPolicyUrl"
          :error="fieldError('consentHealth')"
          testid="consent-health"
        />
        <ConsentCheckbox
          v-model="form.consentImage"
          :label="t('signup.consentImage')"
          :description="CONSENT_TEXTS.image.body"
          :policy-url="pilgrimage.active?.privacyPolicyUrl"
          :error="fieldError('consentImage')"
          testid="consent-image"
        />

        <q-btn
          type="submit"
          color="primary"
          no-caps
          size="lg"
          class="full-width q-mt-md"
          :loading="busy"
          :label="t('signup.submit')"
          data-testid="registration-submit"
        />
      </q-form>
    </div>
  </div>
</template>
