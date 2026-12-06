<script setup lang="ts">
/**
 * Zapis na pielgrzymkę - formularz wg `signupSchema`, zapis do `participants`
 * przez repozytorium (user = zalogowany, pilgrimage = wybrana, zgody RODO
 * z wersją i datą po stronie API).
 */
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import {
  CONSENT_TEXTS,
  CONSENT_VERSION,
  signupSchema,
  type AppError,
  type PublicPilgrimage,
} from '@ordynariat/shared'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'
import { writeQueue } from '@/app/queue'
import { scrollToElement } from '@/utils/scroll'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import ConsentCheckbox from '@/features/registration/components/ConsentCheckbox.vue'

const { t } = useI18n()
const route = useRoute()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const updatePrompt = useUpdatePrompt()

type SignupForm = {
  pilgrimageId: string
  firstName: string
  lastName: string
  email: string
  phone: string
  birthDate: string
  pesel: string
  address?: string
  militaryUnit: string
  rank: string
  position: string
  consentProcessing: boolean
  consentImage: boolean
}
/** Kontekst potrzebny formularzowi - wspólny dla przypisanej i publicznej pielgrzymki. */
type SignupPilgrimage = Pick<PublicPilgrimage, 'id' | 'name' | 'enrollmentOpen' | 'privacyPolicyUrl'>

const form = reactive<SignupForm>({
  pilgrimageId: pilgrimage.active?.id ?? '',
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  birthDate: '',
  pesel: '',
  militaryUnit: '',
  rank: '',
  position: '',
  consentProcessing: false,
  consentImage: false,
})

const errors = ref<Record<string, string>>({})
const formRoot = ref<HTMLElement | null>(null)
const done = ref(false)
const queued = ref(false)
const busy = ref(false)

/** Publiczna lista dla gościa i konta bez przypisania (PR-01). */
const publicPilgrimages = ref<PublicPilgrimage[]>([])
const publicLoading = ref(true)
const selectedId = ref('')

const fieldError = (field: string): string | undefined => errors.value[field]
const selected = computed<SignupPilgrimage | null>(() => {
  const fromList = publicPilgrimages.value.find((item) => item.id === selectedId.value)
  if (fromList) return fromList
  if (pilgrimage.active) return pilgrimage.active
  return publicPilgrimages.value[0] ?? null
})
/** Picker zawsze gdy lista publiczna niepusta - też dla usera z przypisaną. */
const showPilgrimagePicker = computed(() => publicPilgrimages.value.length > 0)
/** Formularz ważny gdy wymagane pola niepuste (pierwsza linia obrony; druga to signupSchema w submit). */
const valid = computed(() =>
  [form.firstName, form.lastName, form.email, form.phone, form.militaryUnit, form.rank, form.position].every(
    (value) => value.trim() !== '',
  ),
)
const pilgrimageOptions = computed(() =>
  publicPilgrimages.value.map((item) => ({
    label: item.enrollmentOpen ? item.name : t('signup.closedOption', { name: item.name }),
    value: item.id,
  })),
)
const enrollmentOpen = computed(() => selected.value?.enrollmentOpen ?? false)
const loadingPilgrimages = computed(() => !selected.value && (publicLoading.value || pilgrimage.loading))

const readableError = (error: AppError): string => {
  if (error.kind === 'forbidden' || error.status === 403) return t('signup.forbidden')
  if (error.status === 409) return t('signup.conflict')
  return error.message
}

/** Lista publiczna działa też dla zalogowanego bez przypisania. */
const loadPublicPilgrimages = async (): Promise<void> => {
  publicLoading.value = true
  delete errors.value.form
  try {
    const repos = await session.loadRepos()
    const result = await repos.pilgrimages.publicSignupOptions()
    if (!result.ok) {
      errors.value = { form: readableError(result.error) }
      return
    }
    publicPilgrimages.value = result.data
    const requested = typeof route.query.pielgrzymka === 'string' ? route.query.pielgrzymka : ''
    const fallback = result.data.find((item) => item.enrollmentOpen) ?? result.data[0]
    const activeId = pilgrimage.active?.id ?? ''
    selectedId.value = result.data.some((item) => item.id === activeId)
      ? activeId
      : result.data.some((item) => item.id === requested)
        ? requested
        : (fallback?.id ?? '')
  } finally {
    publicLoading.value = false
  }
}

const retryPublicPilgrimages = (): void => {
  void loadPublicPilgrimages()
}

const newIdempotencyKey = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

/** Szkic w sessionStorage przeżywa przeładowanie przy aktualizacji (P-05, F-10). */
const DRAFT_KEY = 'ordynariat:signup:draft'
/**
 * Pole wrażliwe, które NIGDY nie trafia do szkicu: PESEL (identyfikator).
 * Szkic odtwarza tylko pola niezbędne do wypełnienia formularza.
 */
const SENSITIVE_DRAFT_FIELDS = ['pesel'] as const
type SignupDraft = Omit<SignupForm, (typeof SENSITIVE_DRAFT_FIELDS)[number]>
const toDraft = (source: SignupForm): SignupDraft => {
  const { pesel: _pesel, ...draft } = source
  void _pesel
  return draft
}
const saveDraft = (): void => {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(toDraft(form)))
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
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SignupForm>
      // Szkice sprzed poprawki mogły zawierać pola wrażliwe - odrzucamy je.
      for (const field of SENSITIVE_DRAFT_FIELDS) delete parsed[field]
      Object.assign(form, parsed)
    }
  } catch {
    /* uszkodzony szkic ignorujemy */
  }
  unregisterDirtyGuard = updatePrompt.registerDirtyGuard(() => JSON.stringify(form) !== initialForm)
  void loadPublicPilgrimages()
})
onUnmounted(() => {
  unregisterDirtyGuard?.()
  // Wyjście z widoku kasuje szkic (przeładowanie strony nie wywołuje
  // onUnmounted, więc szkic P-05 przeżywa „Odśwież" przy aktualizacji).
  clearDraft()
})

const submit = async (): Promise<void> => {
  errors.value = {}
  const parsed = signupSchema.safeParse({ ...form, pilgrimageId: selected.value?.id ?? '' })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.')
      if (!errors.value[key]) errors.value[key] = t(String(issue.message))
    }
    // Nieudany submit przewija do pierwszego błędnego pola. Klasa `q-field--error`
    // pojawia się dopiero po przeliczeniu pól Quasara, więc dodatkowo szukamy po `name`.
    await nextTick()
    const firstKey = String(parsed.error.issues[0]?.path[0] ?? '')
    const fieldName = firstKey.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)
    const firstError =
      formRoot.value?.querySelector('.q-field--error') ??
      (fieldName ? formRoot.value?.querySelector(`[name="${fieldName}"]`)?.closest('.q-field') : null)
    if (firstError) scrollToElement(firstError, 16)
    return
  }
  busy.value = true
  const input = {
    ...parsed.data,
    consentVersion: CONSENT_VERSION,
    // Konto zalogowane musi powiązać zapis z `user` - reguła create tego wymaga.
    userId: session.userId ?? undefined,
  }
  const idempotencyKey = newIdempotencyKey()

  try {
    // Bez sieci nie ma po co czekać na timeout - od razu do kolejki.
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await writeQueue.enqueue({
        kind: 'registration.submit',
        payload: input,
        idempotencyKey,
        ownerId: session.userId ?? 'anon',
      })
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
      await writeQueue.enqueue({
        kind: 'registration.submit',
        payload: input,
        idempotencyKey,
        ownerId: session.userId ?? 'anon',
      })
      queued.value = true
      clearDraft()
      return
    }
    errors.value = { form: readableError(result.error) }
  } catch (error) {
    errors.value = {
      form: error instanceof Error ? error.message : t('signup.error'),
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div ref="formRoot" class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 640px">
      <q-banner v-if="done" dense class="bg-positive text-white q-mb-md" data-testid="signup-done">
        {{ t('signup.done') }}
        <template v-if="session.isAuthenticated" #action>
          <q-btn
            flat
            no-caps
            :label="t('signup.goToAccount')"
            :to="{ name: 'moje-konto' }"
            data-testid="signup-account-link"
          />
        </template>
      </q-banner>
      <q-banner v-else-if="queued" dense class="bg-info text-white q-mb-md" data-testid="signup-queued">
        {{ t('signup.queued') }}
      </q-banner>

      <q-banner
        v-if="errors['form']"
        dense
        class="bg-negative text-white q-mb-md"
        data-testid="signup-load-error"
      >
        {{ errors['form'] }}
        <template #action>
          <q-btn
            flat
            no-caps
            :label="t('common.retry')"
            data-testid="signup-retry"
            @click="retryPublicPilgrimages"
          />
        </template>
      </q-banner>

      <q-banner
        v-if="loadingPilgrimages"
        dense
        class="bg-info text-white q-mb-md"
        data-testid="signup-loading"
      >
        {{ t('common.loading') }}
      </q-banner>
      <q-banner
        v-else-if="!selected && !errors['form']"
        dense
        class="bg-warning text-black q-mb-md"
        data-testid="signup-no-pilgrimage"
      >
        {{ t('signup.noPilgrimages') }}
      </q-banner>

      <q-select
        v-if="!done && !queued && selected && showPilgrimagePicker"
        v-model="selectedId"
        name="pilgrimage"
        :options="pilgrimageOptions"
        :label="t('signup.choosePilgrimage')"
        emit-value
        map-options
        outlined
        class="q-mb-md"
        data-testid="signup-pilgrimage"
      />

      <p
        v-if="!done && !queued && selected && !showPilgrimagePicker"
        class="text-body2 text-grey-7 q-mb-md"
        data-testid="signup-pilgrimage-name"
      >
        {{ selected.name }}
      </p>

      <q-banner
        v-if="!done && !queued && selected && !enrollmentOpen"
        dense
        class="bg-warning text-black q-mb-md"
      >
        {{ t('signup.closed') }}
      </q-banner>

      <q-form
        v-if="!done && !queued && selected && enrollmentOpen"
        data-testid="registration-form"
        novalidate
        @submit.prevent="submit"
      >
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
          :error-message="fieldError('birthDate')"
          :error="!!fieldError('birthDate')"
          type="date"
          outlined
          class="q-mb-sm"
        />
        <q-input
          v-model="form.militaryUnit"
          name="military-unit"
          autocomplete="organization"
          :label="t('signup.militaryUnit')"
          :error-message="fieldError('militaryUnit')"
          :error="!!fieldError('militaryUnit')"
          outlined
          class="q-mb-sm"
          data-testid="signup-military-unit"
        />
        <q-input
          v-model="form.rank"
          name="rank"
          autocomplete="organization-title"
          :label="t('signup.rank')"
          :error-message="fieldError('rank')"
          :error="!!fieldError('rank')"
          outlined
          class="q-mb-sm"
          data-testid="signup-rank"
        />
        <q-input
          v-model="form.position"
          name="position"
          :label="t('signup.position')"
          :error-message="fieldError('position')"
          :error="!!fieldError('position')"
          outlined
          class="q-mb-sm"
          data-testid="signup-position"
        />

        <ConsentCheckbox
          v-model="form.consentProcessing"
          :label="t('signup.consentProcessing')"
          :description="CONSENT_TEXTS.processing.body"
          :policy-url="selected.privacyPolicyUrl"
          :error="fieldError('consentProcessing')"
          testid="consent-processing"
          required
        />
        <ConsentCheckbox
          v-model="form.consentImage"
          :label="t('signup.consentImage')"
          :description="CONSENT_TEXTS.image.body"
          :policy-url="selected.privacyPolicyUrl"
          :error="fieldError('consentImage')"
          testid="consent-image"
          required
        />

        <q-btn
          type="submit"
          color="primary"
          no-caps
          size="lg"
          class="full-width q-mt-md"
          :loading="busy"
          :disable="!form.consentProcessing || !form.consentImage || busy || !valid"
          :label="t('signup.submit')"
          data-testid="registration-submit"
        />
      </q-form>
    </div>
  </div>
</template>
