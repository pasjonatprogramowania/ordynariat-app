<script setup lang="ts">
/**
 * Szyfrowanie czatu end-to-end (ADR-0060): jednorazowe pokazanie kodu odzyskiwania
 * po pierwszej konfiguracji albo odblokowanie czatu kodem na nowym urządzeniu.
 * Dialog nie zamyka się przypadkiem — użytkownik musi świadomie potwierdzić.
 */
import { QBtn, QCard, QCardActions, QCardSection, QCheckbox, QDialog, QExpansionItem, QInput } from 'quasar'
import { computed, ref, watch } from 'vue'
import { useClipboard } from '../../composables/useClipboard.js'

const props = defineProps<{
  /** Kod do jednorazowego pokazania (po konfiguracji lub resecie) — ma pierwszeństwo. */
  recoveryCode: string | null
  /** Żądanie użytkownika: `recover` = pole na kod, `reset` = potwierdzenie resetu. Sam stan `needs_recovery` nie otwiera dialogu. */
  request?: 'recover' | 'reset' | null
  busy?: boolean
  error?: string
  /** Prostsze drogi odblokowania niż awaryjny kod (opcjonalne - starszy host ich nie ma). */
  canPasskey?: boolean
  canQrUnlock?: boolean
  canFreshOtp?: boolean
}>()

const emit = defineEmits<{
  (e: 'ack'): void
  (e: 'recover', code: string): void
  (e: 'reset'): void
  (e: 'close'): void
  (e: 'recover-passkey'): void
  (e: 'open-qr-unlock'): void
  (e: 'request-fresh-otp'): void
}>()

/** Czy jest choć jedna prostsza droga: wtedy awaryjny kod chowamy do rozwijanego bloku. */
const hasSimpleOption = computed(() => Boolean(props.canPasskey || props.canQrUnlock || props.canFreshOtp))

const dismissed = ref(false)
const code = ref('')
const confirmReset = ref(props.request === 'reset')
const copied = ref(false)
/** Świadome potwierdzenie zapisania kodu: bez niego „Zapisałem kod" jest zablokowany. */
const ackConfirmed = ref(false)
/** Błąd kodu jest wspólny dla obu operacji: na potwierdzeniu resetu pokazujemy go dopiero po próbie resetu z tego ekranu. */
const resetAttempted = ref(false)

const open = computed(
  () => !dismissed.value && (Boolean(props.recoveryCode) || props.request != null || confirmReset.value),
)

// Nowe żądanie (albo nowy kod) ma znowu pokazać dialog, także po wcześniejszym „Później".
watch(
  () => [props.recoveryCode, props.request] as const,
  ([recoveryCode, request], previous) => {
    dismissed.value = false
    resetAttempted.value = false
    if (recoveryCode) {
      confirmReset.value = false
      // Nowy kod (np. po resecie) wymaga ponownego potwierdzenia zapisania.
      if (recoveryCode !== previous?.[0]) ackConfirmed.value = false
    }
    if (request) confirmReset.value = request === 'reset'
    // Udany reset z zapieczętowaną kopią czyści żądanie bez kodu - inaczej dialog zostaje otwarty na zawsze.
    else if (previous?.[1]) confirmReset.value = false
  },
)

const confirmAck = (): void => {
  if (!ackConfirmed.value) return
  ackConfirmed.value = false
  emit('ack')
}

const close = (): void => {
  dismissed.value = true
  confirmReset.value = false
  resetAttempted.value = false
  emit('close')
}

const openReset = (): void => {
  resetAttempted.value = false
  confirmReset.value = true
}

const requestReset = (): void => {
  resetAttempted.value = true
  emit('reset')
}

const backFromReset = (): void => {
  resetAttempted.value = false
  // Potwierdzenie otwarte z paska w pokoju wraca do paska; z „Nie mam kodu" do wpisania kodu.
  if (props.request === 'reset') close()
  else confirmReset.value = false
}

const { copy: copyToClipboard } = useClipboard()

const copy = async (): Promise<void> => {
  copied.value = await copyToClipboard(props.recoveryCode ?? '')
}
</script>

<template>
  <QDialog :model-value="open" persistent>
    <QCard style="width: min(94vw, 440px); border-radius: 16px" data-testid="e2ee-dialog">
      <template v-if="recoveryCode">
        <QCardSection>
          <div class="text-subtitle1 text-weight-bold">Zapisz kod odzyskiwania</div>
          <p class="text-body2 q-mt-sm">
            Czat jest szyfrowany end-to-end: nikt poza uczestnikami pokoju, nawet serwer, nie przeczyta
            wiadomości. Ten kod jest jedynym sposobem odzyskania historii na nowym telefonie. Zapisz go na
            kartce. Nie pokażemy go drugi raz.
          </p>
          <div
            class="text-weight-medium text-center q-pa-md q-my-md"
            style="
              font-family: monospace;
              border: 1px solid var(--q-border, currentColor);
              border-radius: 12px;
              letter-spacing: 0.5px;
              white-space: nowrap;
              font-size: clamp(14px, 4.4vw, 20px);
            "
            data-testid="e2ee-recovery-code"
          >
            {{ recoveryCode }}
          </div>
          <QBtn
            flat
            no-caps
            icon="mdi-content-copy"
            :label="copied ? 'Skopiowano' : 'Skopiuj kod'"
            style="min-height: 44px"
            @click="copy"
          />
          <QCheckbox
            v-model="ackConfirmed"
            class="q-mt-md"
            style="min-height: 44px; min-width: 44px"
            label="Zapisałem kod i rozumiem, że bez niego nie odzyskam historii na nowym urządzeniu."
            data-testid="e2ee-ack-confirm"
          />
        </QCardSection>
        <QCardActions align="right" class="q-pa-md">
          <QBtn
            color="primary"
            unelevated
            no-caps
            label="Zapisałem kod"
            style="min-height: 44px"
            data-testid="e2ee-ack"
            :disable="!ackConfirmed"
            @click="confirmAck"
          />
        </QCardActions>
      </template>

      <template v-else-if="!confirmReset">
        <QCardSection>
          <div class="text-subtitle1 text-weight-bold">Odblokuj czat na tym telefonie</div>
          <p class="text-body2 q-mt-sm">
            {{
              hasSimpleOption
                ? 'Wybierz najprostszy sposób. Awaryjny kod jest potrzebny tylko wtedy, gdy nic innego nie zadziała.'
                : 'Wpisz kod odzyskiwania zapisany przy pierwszym uruchomieniu czatu.'
            }}
          </p>
          <div v-if="hasSimpleOption" class="column q-gutter-sm q-mb-md">
            <QBtn
              v-if="canPasskey"
              outline
              no-caps
              color="primary"
              icon="mdi-fingerprint"
              label="Odblokuj odciskiem palca / FaceID"
              class="full-width"
              style="min-height: 44px"
              data-testid="e2ee-passkey-btn"
              :loading="busy"
              @click="emit('recover-passkey')"
            />
            <QBtn
              v-if="canQrUnlock"
              outline
              no-caps
              color="primary"
              icon="mdi-qrcode-scan"
              label="Odblokuj telefonem (kod QR)"
              class="full-width"
              style="min-height: 44px"
              data-testid="e2ee-qr-unlock-btn"
              @click="emit('open-qr-unlock')"
            />
            <QBtn
              v-if="canFreshOtp"
              outline
              no-caps
              color="primary"
              icon="mdi-email-fast-outline"
              label="Wyślij nowy kod na e-mail (OTP)"
              class="full-width"
              style="min-height: 44px"
              data-testid="e2ee-fresh-otp-btn"
              @click="emit('request-fresh-otp')"
            />
          </div>
          <QExpansionItem
            v-if="hasSimpleOption"
            label="Wpisz awaryjny kod odzyskiwania (ostateczność)"
            caption="Na wypadek utraty telefonu i dostępu do e-maila"
            header-class="text-body1"
            data-testid="e2ee-code-expansion"
          >
            <QInput
              v-model="code"
              outlined
              autocapitalize="characters"
              autocomplete="off"
              label="Kod odzyskiwania"
              placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
              :error="Boolean(error)"
              :error-message="error"
              data-testid="e2ee-code-input"
              input-style="font-size:max(16px, var(--fs-md));"
              class="q-mt-sm"
              @keyup.enter="emit('recover', code)"
            />
          </QExpansionItem>
          <QInput
            v-else
            v-model="code"
            outlined
            autocapitalize="characters"
            autocomplete="off"
            label="Kod odzyskiwania"
            placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
            :error="Boolean(error)"
            :error-message="error"
            data-testid="e2ee-code-input"
            input-style="font-size:max(16px, var(--fs-md));"
            @keyup.enter="emit('recover', code)"
          />
        </QCardSection>
        <QCardActions align="between" class="q-pa-md">
          <QBtn
            flat
            no-caps
            label="Nie mam kodu"
            style="min-height: 44px"
            data-testid="e2ee-no-code"
            @click="openReset"
          />
          <QBtn
            color="primary"
            unelevated
            no-caps
            label="Odblokuj czat"
            :loading="busy"
            :disable="code.trim().length < 20"
            style="min-height: 44px"
            data-testid="e2ee-recover"
            @click="emit('recover', code)"
          />
        </QCardActions>
        <QCardActions class="q-pa-md q-pt-none">
          <QBtn
            flat
            no-caps
            label="Później"
            class="full-width"
            style="min-height: 44px"
            data-testid="e2ee-later"
            @click="close"
          />
        </QCardActions>
      </template>

      <template v-else>
        <QCardSection>
          <div class="text-subtitle1 text-weight-bold">Zacząć od nowa?</div>
          <p class="text-body2 q-mt-sm">
            Bez kodu nie odczytasz starych wiadomości na tym telefonie. Nowe wiadomości będą działać
            normalnie, a osoby z pokoju odblokują Ci je automatycznie. Tej operacji nie można cofnąć.
          </p>
          <p
            v-if="error && resetAttempted"
            role="alert"
            class="text-body2 text-negative q-mt-sm"
            data-testid="e2ee-reset-error"
          >
            {{ error }}
          </p>
        </QCardSection>
        <QCardActions align="between" class="q-pa-md">
          <QBtn flat no-caps label="Wróć" style="min-height: 44px" @click="backFromReset" />
          <QBtn
            color="negative"
            unelevated
            no-caps
            label="Zacznij od nowa"
            :loading="busy"
            style="min-height: 44px"
            data-testid="e2ee-reset"
            @click="requestReset"
          />
        </QCardActions>
      </template>
    </QCard>
  </QDialog>
</template>
