<script setup lang="ts">
/**
 * Odblokowanie czatu na komputerze kodem QR (E2EE): komputer pokazuje kod,
 * zalogowany telefon skanuje go i zatwierdza, a komputer odpytuje o wynik.
 * Callbacki sieci są wstrzykiwane, więc komponent działa w web i admin.
 */
import { QBtn, QCard, QDialog, QSkeleton } from 'quasar'
import qrcode from 'qrcode-generator'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { encodePairingQr } from './chatQrPairingPayload.js'

interface PairingSession {
  pairingId: string
  verifyCode: string
  ephemeralPub: string
  expiresAt: string
}

interface PairingPollResult {
  status: 'pending' | 'approved' | 'consumed' | 'expired'
  wrappedPayload?: string
}

const props = withDefaults(
  defineProps<{
    startPairing: () => Promise<PairingSession>
    pollPairing: (pairingId: string) => Promise<PairingPollResult>
    pollIntervalMs?: number
  }>(),
  { pollIntervalMs: 2000 },
)

const model = defineModel<boolean>({ required: true })

const emit = defineEmits<{
  (e: 'unlocked', payload: { pairingId: string; wrappedPayload: string }): void
}>()

const phase = ref<'loading' | 'active' | 'expired' | 'error'>('loading')
const session = ref<PairingSession | null>(null)
const error = ref('')
const now = ref(Date.now())
let pollTimer: ReturnType<typeof setInterval> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
/** Numer bieżącej próby: spóźniona odpowiedź po zamknięciu/odświeżeniu jest ignorowana. */
let generation = 0

const remainingMs = computed(() => {
  if (!session.value) return 0
  const expires = Date.parse(session.value.expiresAt)
  return Number.isFinite(expires) ? Math.max(0, expires - now.value) : 0
})

const countdown = computed(() => {
  const total = Math.ceil(remainingMs.value / 1000)
  const minutes = String(Math.floor(total / 60)).padStart(2, '0')
  const seconds = String(total % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
})

const image = computed(() => {
  if (!session.value) return ''
  const qr = qrcode(0, 'M')
  qr.addData(encodePairingQr(session.value))
  qr.make()
  return qr.createDataURL(6, 4)
})

const stopTimers = (): void => {
  if (pollTimer != null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (tickTimer != null) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

const expire = (): void => {
  stopTimers()
  phase.value = 'expired'
}

const poll = async (pairingId: string, run: number): Promise<void> => {
  if (run !== generation) return
  try {
    const result = await props.pollPairing(pairingId)
    if (run !== generation) return
    if (result.status === 'approved' && result.wrappedPayload) {
      stopTimers()
      emit('unlocked', { pairingId, wrappedPayload: result.wrappedPayload })
      model.value = false
      return
    }
    if (result.status === 'expired' || result.status === 'consumed') expire()
  } catch {
    // Pojedynczy błąd sieci nie przerywa oczekiwania: kolejna próba za chwilę.
  }
}

const start = async (): Promise<void> => {
  generation += 1
  const run = generation
  stopTimers()
  phase.value = 'loading'
  session.value = null
  error.value = ''
  try {
    const next = await props.startPairing()
    if (run !== generation) return
    session.value = next
    now.value = Date.now()
    if (Date.parse(next.expiresAt) <= now.value) {
      expire()
      return
    }
    phase.value = 'active'
    tickTimer = setInterval(() => {
      now.value = Date.now()
      if (remainingMs.value <= 0) expire()
    }, 1000)
    pollTimer = setInterval(() => {
      void poll(next.pairingId, run)
    }, props.pollIntervalMs)
  } catch {
    if (run !== generation) return
    error.value = 'Nie udało się przygotować kodu. Spróbuj ponownie.'
    phase.value = 'error'
  }
}

watch(
  model,
  (open) => {
    if (open) {
      void start()
    } else {
      generation += 1
      stopTimers()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  generation += 1
  stopTimers()
})
</script>

<template>
  <QDialog v-model="model">
    <QCard
      class="q-pa-md"
      style="width: min(94vw, 420px); border-radius: 16px"
      data-testid="e2ee-qr-unlock-dialog"
    >
      <div class="text-subtitle1 text-weight-bold q-mb-sm">Odblokuj czat na komputerze</div>

      <div v-if="phase === 'loading'" data-testid="e2ee-qr-loading">
        <QSkeleton type="rect" height="240px" class="q-mb-sm" />
        <div class="text-body2">Przygotowuję kod…</div>
      </div>

      <template v-else-if="phase === 'active' && session">
        <div class="bg-white q-pa-sm flex flex-center q-mb-sm" style="border-radius: 16px">
          <img
            :src="image"
            alt="Kod QR do odblokowania komputera"
            class="full-width"
            data-testid="e2ee-qr-image"
          />
        </div>
        <div class="text-center">
          <div class="text-caption">Kod kontrolny</div>
          <div class="text-h4 text-weight-bold" data-testid="e2ee-qr-verify-code">
            {{ session.verifyCode }}
          </div>
          <div class="text-body2 q-mt-xs">
            Ważny jeszcze <span data-testid="e2ee-qr-countdown">{{ countdown }}</span>
          </div>
        </div>
        <ol class="text-body2 q-mt-md q-pl-md">
          <li>Otwórz aplikację na telefonie</li>
          <li>Wejdź w Konto → Bezpieczeństwo czatu → Odblokuj komputer</li>
          <li>Skieruj aparat na ten kod</li>
        </ol>
      </template>

      <template v-else>
        <div class="text-body1 text-weight-medium" data-testid="e2ee-qr-expired">
          {{ error || 'Kod wygasł' }}
        </div>
        <div class="text-body2 q-mt-xs">Wygeneruj nowy kod i spróbuj ponownie.</div>
        <QBtn
          unelevated
          no-caps
          color="primary"
          class="full-width q-mt-md"
          label="Wygeneruj nowy kod"
          data-testid="e2ee-qr-refresh"
          style="min-height: 44px"
          @click="start"
        />
      </template>
    </QCard>
  </QDialog>
</template>
