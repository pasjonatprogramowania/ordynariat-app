<script setup lang="ts">
/**
 * Zatwierdzenie odblokowania komputera na zalogowanym telefonie: skan kodu QR
 * (istniejący ChatQrScannerDialog), potwierdzenie kodu kontrolnego i wywołanie
 * wstrzykniętej akcji parowania. Bez własnej logiki sieciowej.
 */
import { QBtn, QCard, QDialog, QIcon } from 'quasar'
import { ref, watch } from 'vue'
import ChatQrScannerDialog from './ChatQrScannerDialog.vue'
import { parsePairingQr, type PairingQrData } from './chatQrPairingPayload.js'

const props = defineProps<{
  approvePairing: (input: PairingQrData) => Promise<void>
}>()

const model = defineModel<boolean>({ required: true })

const emit = defineEmits<{
  (e: 'approved', pairingId: string): void
}>()

type Step = 'scan' | 'confirm' | 'done'

const step = ref<Step>('scan')
const scannerOpen = ref(false)
const scanned = ref<PairingQrData | null>(null)
const scanError = ref('')
const actionError = ref('')
const busy = ref(false)

const reset = (): void => {
  step.value = 'scan'
  scanned.value = null
  scanError.value = ''
  actionError.value = ''
  busy.value = false
  scannerOpen.value = true
}

watch(
  model,
  (open) => {
    if (open) reset()
  },
  { immediate: true },
)

const onScanned = (value: string): void => {
  scannerOpen.value = false
  const result = parsePairingQr(value)
  if (!result.ok) {
    scanned.value = null
    scanError.value = 'To nie jest kod odblokowania z tej aplikacji.'
    return
  }
  scanned.value = result.data
  scanError.value = ''
  actionError.value = ''
  step.value = 'confirm'
}

const scanAgain = (): void => {
  scanError.value = ''
  scannerOpen.value = true
}

const errorInfo = (error: unknown): { status: number | null; code: string | null } => {
  const record =
    typeof error === 'object' && error !== null ? (error as { status?: unknown; code?: unknown }) : {}
  return {
    status: typeof record.status === 'number' ? record.status : null,
    code: typeof record.code === 'string' ? record.code : null,
  }
}

const approve = async (): Promise<void> => {
  if (!scanned.value) return
  busy.value = true
  actionError.value = ''
  try {
    await props.approvePairing(scanned.value)
    step.value = 'done'
    emit('approved', scanned.value.pairingId)
  } catch (error) {
    const { status, code } = errorInfo(error)
    actionError.value =
      status === 410 || code === 'expired'
        ? 'Kod wygasł — odśwież kod na komputerze.'
        : status === 403 || status === 404
          ? 'Kod należy do innego konta lub jest nieaktualny.'
          : 'Nie udało się odblokować komputera. Spróbuj ponownie.'
  } finally {
    busy.value = false
  }
}

const cancel = (): void => {
  model.value = false
}
</script>

<template>
  <QDialog v-model="model">
    <QCard
      class="q-pa-md"
      style="width: min(94vw, 440px); border-radius: 16px"
      data-testid="e2ee-qr-approve-dialog"
    >
      <template v-if="step === 'scan'">
        <div class="text-subtitle1 text-weight-bold">Odblokuj komputer</div>
        <div v-if="scanError" class="text-body1 q-mt-sm text-negative" data-testid="e2ee-qr-scan-error">
          {{ scanError }}
        </div>
        <div v-else class="text-body2 q-mt-sm">Zeskanuj kod QR pokazany na komputerze.</div>
        <QBtn
          unelevated
          no-caps
          color="primary"
          class="full-width q-mt-md"
          label="Skanuj kod"
          data-testid="e2ee-qr-scan-btn"
          style="min-height: 44px"
          @click="scannerOpen = true"
        />
        <QBtn
          v-if="scanError"
          flat
          no-caps
          class="full-width q-mt-sm"
          label="Skanuj ponownie"
          data-testid="e2ee-qr-scan-again"
          style="min-height: 44px"
          @click="scanAgain"
        />
      </template>

      <template v-else-if="step === 'confirm' && scanned">
        <div class="text-subtitle1 text-weight-bold">Czy kod na komputerze jest taki sam?</div>
        <div class="text-center text-h3 text-weight-bold q-my-md" data-testid="e2ee-qr-confirm-code">
          {{ scanned.verifyCode }}
        </div>
        <div class="text-body2">
          Jeśli tak, potwierdź odblokowanie. Komputer od razu odzyska dostęp do czatu.
        </div>
        <div v-if="actionError" class="text-body2 text-negative q-mt-sm" data-testid="e2ee-qr-approve-error">
          {{ actionError }}
        </div>
        <QBtn
          unelevated
          no-caps
          color="primary"
          class="full-width q-mt-md"
          label="Odblokuj komputer"
          :loading="busy"
          data-testid="e2ee-qr-confirm-btn"
          style="min-height: 44px"
          @click="approve"
        />
        <QBtn
          flat
          no-caps
          class="full-width q-mt-sm"
          label="Anuluj"
          data-testid="e2ee-qr-cancel-btn"
          style="min-height: 44px"
          @click="cancel"
        />
      </template>

      <template v-else>
        <div class="row items-center q-gutter-x-sm">
          <QIcon name="mdi-check-circle" size="28px" class="text-positive" />
          <div class="text-subtitle1 text-weight-bold" data-testid="e2ee-qr-approved">
            Komputer został odblokowany
          </div>
        </div>
        <QBtn
          flat
          no-caps
          class="full-width q-mt-md"
          label="Zamknij"
          style="min-height: 44px"
          @click="cancel"
        />
      </template>

      <ChatQrScannerDialog
        v-model="scannerOpen"
        hint="Skieruj kamerę na kod QR z ekranu komputera."
        @scanned="onScanned"
      />
    </QCard>
  </QDialog>
</template>
