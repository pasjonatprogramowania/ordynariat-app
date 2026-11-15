<script setup lang="ts">
/** Skaner QR (Z-24): kamera + BarcodeDetector; po poprawnym odczycie emituje wartość. */
import { QBtn, QDialog, QIcon } from 'quasar'
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'scanned', value: string): void
}>()

const video = ref<HTMLVideoElement | null>(null)
const error = ref('')
let stream: MediaStream | null = null
let timer: number | null = null

const supported = (): boolean =>
  typeof navigator !== 'undefined' && 'mediaDevices' in navigator && 'BarcodeDetector' in window

const stop = (): void => {
  if (timer != null) {
    window.clearInterval(timer)
    timer = null
  }
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
}

const start = async (): Promise<void> => {
  error.value = ''
  if (!supported()) {
    error.value = 'Skaner QR nie jest dostępny w tej przeglądarce. Użyj aplikacji na telefonie.'
    return
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    if (video.value) {
      video.value.srcObject = stream
      await video.value.play()
    }
    const Detector = (
      window as unknown as {
        BarcodeDetector: new (o: { formats: string[] }) => {
          detect: (v: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>
        }
      }
    ).BarcodeDetector
    const detector = new Detector({ formats: ['qr_code'] })
    timer = window.setInterval(async () => {
      if (!video.value) return
      try {
        const codes = await detector.detect(video.value)
        const value = codes[0]?.rawValue?.trim()
        if (value) {
          emit('scanned', value)
          emit('update:modelValue', false)
        }
      } catch {
        /* kolejna klatka */
      }
    }, 400)
  } catch {
    error.value = 'Brak dostępu do kamery. Zezwól na kamerę w ustawieniach i spróbuj ponownie.'
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) void start()
    else stop()
  },
)

onBeforeUnmount(stop)
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)">
    <div class="bg-dark text-white q-pa-md" style="width: min(92vw, 380px); border-radius: 12px">
      <div class="row items-center justify-between q-mb-sm">
        <div class="row items-center q-gutter-x-xs">
          <QIcon name="mdi-qrcode-scan" size="22px" />
          <span class="text-subtitle1">Skanuj kod QR</span>
        </div>
        <QBtn
          flat
          round
          dense
          icon="mdi-close"
          aria-label="Zamknij"
          @click="emit('update:modelValue', false)"
        />
      </div>
      <video ref="video" playsinline muted class="full-width" style="border-radius: 8px; min-height: 200px" />
      <div v-if="error" class="text-caption text-warning q-mt-sm">{{ error }}</div>
      <div v-else class="text-caption q-mt-sm">Skieruj kamerę na kod QR, aby potwierdzić obecność.</div>
    </div>
  </QDialog>
</template>
