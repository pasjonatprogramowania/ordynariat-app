/** * Przełącznik powiadomień push (E5, C-03, ADR-0012 § 6-7). * Zgoda domyślnie wyłączona, wyrażana gestem
użytkownika. iOS bez trybu * standalone pokazuje instrukcję instalacji i nigdy nie prosi o zgodę * systemową.
Bez wsparcia push sekcja jest ukryta. */
<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '@/stores/session'
import {
  PUSH_CONSENT_VERSION,
  isIosWithoutStandalone,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/pwa/push'

const props = defineProps<{
  pilgrimageId: string
  privacyPolicyUrl?: string
}>()

const { t } = useI18n()
const session = useSessionStore()

const supported = ref(false)
const iosInstall = ref(false)
const enabled = ref(false)
const busy = ref(false)
const denied = ref(false)
const failed = ref(false)
const errorMessage = ref('')

onMounted(async () => {
  if (!isPushSupported()) {
    supported.value = false
    return
  }
  supported.value = true
  if (isIosWithoutStandalone()) {
    iosInstall.value = true
    return
  }
  // Jawne sprawdzenie stanu - bez proszenia o zgodę systemową przy starcie.
  const repos = await session.loadRepos()
  const current = await repos.pushSubscriptions.listCurrentUser()
  if (current.ok) {
    enabled.value = current.data.length > 0
  }
})

/** Włączenie zapisuje zgodę, wyłączenie ją wycofuje (jednym przełącznikiem). */
const onToggle = async (next: boolean): Promise<void> => {
  if (busy.value) return
  busy.value = true
  denied.value = false
  failed.value = false
  errorMessage.value = ''
  try {
    if (next) {
      const result = await subscribeToPush({
        pilgrimageId: props.pilgrimageId,
        userId: session.userId ?? '',
        consentVersion: PUSH_CONSENT_VERSION,
      })
      if (result.ok) {
        enabled.value = true
      } else {
        enabled.value = false
        if (result.error.kind === 'forbidden') {
          denied.value = true
        } else {
          failed.value = true
          errorMessage.value = result.error.message
        }
      }
    } else {
      const result = await unsubscribeFromPush()
      if (result.ok) {
        enabled.value = false
      } else {
        enabled.value = true
        failed.value = true
        errorMessage.value = result.error.message
      }
    }
  } finally {
    // Każda ścieżka (także odrzucony promise) zwalnia przełącznik.
    busy.value = false
  }
}
</script>

<template>
  <div v-if="supported">
    <div class="row items-center q-gutter-md">
      <q-toggle
        :model-value="enabled"
        :disable="iosInstall || busy"
        data-testid="push-toggle"
        @update:model-value="onToggle"
      />
      <div class="col">
        <p class="text-body2">{{ t('calendar.pushConsent') }}</p>
        <a
          v-if="privacyPolicyUrl"
          :href="privacyPolicyUrl"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="push-privacy-link"
        >
          {{ privacyPolicyUrl }}
        </a>
      </div>
    </div>
    <p v-if="iosInstall" data-testid="push-ios-install" class="text-body2 q-mt-sm">
      {{ t('calendar.pushIosInstall') }}
    </p>
    <p v-if="denied" data-testid="push-denied" role="alert" class="text-body2 q-mt-sm">
      {{ t('calendar.pushDenied') }}
    </p>
    <p v-if="failed" data-testid="push-error" role="alert" class="text-body2 q-mt-sm">
      {{ errorMessage || t('calendar.pushError') }}
    </p>
  </div>
</template>
