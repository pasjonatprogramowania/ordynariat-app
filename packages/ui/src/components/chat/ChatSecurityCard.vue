<script setup lang="ts">
/**
 * „Bezpieczeństwo czatu" (ADR-0060): status odzyskiwania i odblokowania czatu
 * w języku zrozumiałym dla osób 30–70 lat, bez żargonu kryptograficznego.
 * Wspólny dla aplikacji pielgrzyma i panelu organizatora.
 */
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QExpansionItem, QIcon, QSpinner } from 'quasar'
import { ref } from 'vue'
import { useClipboard } from '../../composables/useClipboard.js'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    /** Czy czat odzyska się sam po zalogowaniu e-mailem (kopia zapieczętowana kluczem serwera). */
    autoRecoveryEnabled: boolean
    /** Czy na tym urządzeniu skonfigurowano odblokowanie odciskiem palca / FaceID. */
    hasPasskey: boolean
    /** Czy przeglądarka i czat potrafią passkey (starszy host nie pokazuje wiersza). */
    passkeySupported?: boolean
    /** Trwały magazyn przeglądarki: `false` = system może usunąć zapisane wiadomości. */
    storagePersistent?: boolean | null
    busy?: boolean
    /** Pobiera aktualny kod awaryjny bez resetowania tożsamości; brak = wyjaśnienie zamiast kodu. */
    loadEmergencyCode?: () => Promise<string | null>
  }>(),
  {
    passkeySupported: false,
    storagePersistent: null,
    busy: false,
    loadEmergencyCode: undefined,
  },
)

const emit = defineEmits<{
  (e: 'setup-passkey'): void
  (e: 'open-qr-scanner'): void
  (e: 'disable-auto-recovery'): void
}>()

const { t } = useChatText()
const { copy } = useClipboard()

const codeDialogOpen = ref(false)
const emergencyCode = ref<string | null>(null)
const codeLoading = ref(false)
const disableDialogOpen = ref(false)

const openCodeDialog = async (): Promise<void> => {
  codeDialogOpen.value = true
  if (!props.loadEmergencyCode) return
  codeLoading.value = true
  try {
    emergencyCode.value = await props.loadEmergencyCode()
  } catch {
    emergencyCode.value = null
  } finally {
    codeLoading.value = false
  }
}

const copyCode = (): void => {
  if (emergencyCode.value) void copy(emergencyCode.value)
}

/** `.txt` z kodem: łatwo wysłać na e-mail albo wydrukować później, bez kopiowania z ekranu. */
const downloadCode = (): void => {
  const code = emergencyCode.value
  if (!code) return
  const blob = new Blob(
    [`Awaryjny kod odzyskiwania czatu Ordynariat\n\n${code}\n\nZapisz go w bezpiecznym miejscu.\n`],
    { type: 'text/plain;charset=utf-8' },
  )
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'kod-awaryjny-czatu.txt'
  link.click()
  URL.revokeObjectURL(url)
}

const printCode = (): void => {
  window.print()
}

const confirmDisable = (): void => {
  disableDialogOpen.value = false
  emit('disable-auto-recovery')
}
</script>

<template>
  <QCard flat bordered class="chat-security-card" data-testid="chat-security-card">
    <QCardSection>
      <div class="row items-center q-gutter-sm">
        <QIcon name="mdi-shield-lock-outline" color="primary" size="28px" />
        <div class="text-subtitle1 text-weight-bold">
          {{ t('chatSecurity.title', 'Bezpieczeństwo czatu') }}
        </div>
      </div>
      <p class="chat-security-text q-mt-sm q-mb-md">
        {{
          t(
            'chatSecurity.intro',
            'Twoje rozmowy są szyfrowane, więc nikt postronny ich nie przeczyta. Tutaj sprawdzisz, jak odzyskać czat na nowym urządzeniu.',
          )
        }}
      </p>

      <div class="chat-security-row" data-testid="chat-security-auto-recovery">
        <div class="col">
          <div class="chat-security-text">
            {{ t('chatSecurity.autoRecovery', 'Automatyczny odzysk po logowaniu e-mailem') }}
          </div>
          <div
            class="chat-security-status"
            :class="autoRecoveryEnabled ? 'text-positive' : 'text-grey-7'"
            data-testid="chat-security-auto-recovery-status"
          >
            {{
              autoRecoveryEnabled
                ? t('chatSecurity.enabled', 'Włączony')
                : t('chatSecurity.disabled', 'Wyłączony')
            }}
          </div>
        </div>
      </div>

      <div v-if="passkeySupported" class="chat-security-row" data-testid="chat-security-passkey">
        <div class="col">
          <div class="chat-security-text">
            {{ t('chatSecurity.passkey', 'Odblokowanie odciskiem palca / FaceID') }}
          </div>
          <div class="chat-security-status text-grey-7" data-testid="chat-security-passkey-status">
            {{
              hasPasskey
                ? t('chatSecurity.passkeyOn', 'Skonfigurowane')
                : t('chatSecurity.passkeyOff', 'Wyłączone')
            }}
          </div>
        </div>
        <QBtn
          v-if="!hasPasskey"
          outline
          no-caps
          color="primary"
          :label="t('chatSecurity.passkeyEnable', 'Włącz')"
          class="chat-security-touch"
          :disable="busy"
          data-testid="chat-security-passkey-enable"
          @click="emit('setup-passkey')"
        />
      </div>

      <QBtn
        outline
        no-caps
        color="primary"
        icon="mdi-qrcode-scan"
        class="full-width q-mt-sm chat-security-touch"
        :label="t('chatSecurity.qr', 'Odblokuj komputer (zeskanuj QR)')"
        :disable="busy"
        data-testid="chat-security-qr-btn"
        @click="emit('open-qr-scanner')"
      />
      <QBtn
        outline
        no-caps
        color="primary"
        icon="mdi-key-outline"
        class="full-width q-mt-sm chat-security-touch"
        :label="t('chatSecurity.code', 'Awaryjny kod odzyskiwania')"
        data-testid="chat-security-code-btn"
        @click="openCodeDialog"
      />

      <div
        v-if="storagePersistent === false"
        class="row no-wrap items-start q-mt-sm text-grey-8"
        data-testid="chat-security-storage-hint"
      >
        <QIcon name="mdi-cellphone-arrow-down" size="18px" class="q-mr-xs" />
        <span class="chat-security-hint">
          {{
            t(
              'chatSecurity.storageHint',
              'Dodaj aplikację do ekranu głównego, aby telefon nie usuwał zapisanych wiadomości.',
            )
          }}
        </span>
      </div>

      <QExpansionItem
        icon="mdi-tune"
        :label="t('chatSecurity.advanced', 'Zaawansowane (tryb ścisły)')"
        class="q-mt-sm"
        data-testid="chat-security-advanced"
      >
        <div class="q-py-sm">
          <p class="chat-security-hint q-mb-sm">
            {{
              t(
                'chatSecurity.advancedHint',
                'Tryb ścisły wyłącza automatyczny odzysk: po zalogowaniu na nowym telefonie czat odblokujesz wyłącznie awaryjnym kodem. Włączaj tylko, jeśli wiesz, że kod masz bezpiecznie zapisany.',
              )
            }}
          </p>
          <QBtn
            flat
            no-caps
            color="negative"
            icon="mdi-lock-alert-outline"
            class="chat-security-touch"
            :label="t('chatSecurity.disable', 'Wyłącz automatyczny odzysk')"
            :disable="busy"
            data-testid="chat-security-disable-auto"
            @click="disableDialogOpen = true"
          />
        </div>
      </QExpansionItem>
    </QCardSection>

    <QDialog v-model="codeDialogOpen" data-testid="chat-security-code-dialog">
      <QCard style="width: min(94vw, 440px); border-radius: 16px">
        <QCardSection>
          <div class="text-subtitle1 text-weight-bold">
            {{ t('chatSecurity.codeTitle', 'Awaryjny kod odzyskiwania') }}
          </div>
          <p class="chat-security-text q-mt-sm">
            {{
              t(
                'chatSecurity.codeHint',
                'Zapisz kod na kartce i schowaj w bezpiecznym miejscu. Będzie potrzebny tylko wtedy, gdy nie odzyskasz czatu automatycznie.',
              )
            }}
          </p>
          <div v-if="codeLoading" class="row justify-center q-pa-md">
            <QSpinner color="primary" size="32px" />
          </div>
          <div
            v-else-if="emergencyCode"
            class="chat-security-code text-weight-medium text-center q-pa-md q-my-md"
            data-testid="chat-security-code"
          >
            {{ emergencyCode }}
          </div>
          <p v-else class="chat-security-text text-grey-8" data-testid="chat-security-code-empty">
            {{
              t(
                'chatSecurity.codeUnavailable',
                'Kod nie jest teraz dostępny na tym urządzeniu. Odblokuj czat, aby go zobaczyć.',
              )
            }}
          </p>
        </QCardSection>
        <QCardActions class="column q-pa-md q-pt-none q-gutter-sm">
          <template v-if="emergencyCode">
            <QBtn
              flat
              no-caps
              icon="mdi-content-copy"
              class="full-width chat-security-touch"
              :label="t('chatSecurity.copy', 'Skopiuj')"
              data-testid="chat-security-code-copy"
              @click="copyCode"
            />
            <QBtn
              flat
              no-caps
              icon="mdi-download"
              class="full-width chat-security-touch"
              :label="t('chatSecurity.download', 'Pobierz (.txt)')"
              data-testid="chat-security-code-download"
              @click="downloadCode"
            />
            <QBtn
              flat
              no-caps
              icon="mdi-printer"
              class="full-width chat-security-touch"
              :label="t('chatSecurity.print', 'Drukuj')"
              data-testid="chat-security-code-print"
              @click="printCode"
            />
          </template>
          <QBtn
            color="primary"
            unelevated
            no-caps
            class="full-width chat-security-touch"
            :label="t('chatSecurity.done', 'Gotowe')"
            data-testid="chat-security-code-done"
            @click="codeDialogOpen = false"
          />
        </QCardActions>
      </QCard>
    </QDialog>

    <QDialog v-model="disableDialogOpen" persistent data-testid="chat-security-disable-dialog">
      <QCard style="width: min(94vw, 440px); border-radius: 16px">
        <QCardSection>
          <div class="text-subtitle1 text-weight-bold">
            {{ t('chatSecurity.disableTitle', 'Wyłączyć automatyczny odzysk?') }}
          </div>
          <p class="chat-security-text q-mt-sm">
            {{
              t(
                'chatSecurity.disableWarning',
                'Po wyłączeniu czat nie odzyska się sam po zalogowaniu na nowym telefonie. Jeśli zgubisz awaryjny kod, nieodwracalnie stracisz dostęp do starszych wiadomości. Tej zmiany nie cofniesz bez nowego kodu.',
              )
            }}
          </p>
        </QCardSection>
        <QCardActions align="right" class="q-pa-md">
          <QBtn
            flat
            no-caps
            class="chat-security-touch"
            :label="t('common.cancel', 'Anuluj')"
            @click="disableDialogOpen = false"
          />
          <QBtn
            color="negative"
            unelevated
            no-caps
            class="chat-security-touch"
            :label="t('chatSecurity.disableConfirm', 'Wyłącz mimo to')"
            data-testid="chat-security-disable-confirm"
            @click="confirmDisable"
          />
        </QCardActions>
      </QCard>
    </QDialog>
  </QCard>
</template>

<style scoped>
.chat-security-text {
  font-size: var(--fs-md, 16px);
  line-height: 1.45;
}

.chat-security-hint {
  font-size: var(--fs-sm, 16px);
  line-height: 1.4;
}

.chat-security-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  padding: 8px 0;
  border-bottom: 1px solid var(--q-border, rgba(0, 0, 0, 0.12));
}

.chat-security-status {
  font-size: var(--fs-md, 16px);
  font-weight: 600;
}

/* Rozwinięcie „Zaawansowane" to też dotyk: etykieta czytelna dla osób 30–70 lat. */
.chat-security-card :deep(.q-item__label) {
  font-size: var(--fs-md, 16px);
}

/* Dotyk: 44 px wysokości i czytelny tekst także na przyciskach Quasara. */
.chat-security-touch {
  min-height: 44px;
  font-size: var(--fs-md, 16px);
}

.chat-security-code {
  font-family: monospace;
  font-size: clamp(16px, 4.4vw, 20px);
  letter-spacing: 0.5px;
  border: 1px solid var(--q-border, currentColor);
  border-radius: 12px;
  overflow-wrap: anywhere;
}
</style>
