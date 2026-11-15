<script setup lang="ts">
/**
 * Skaner QR (Z-24): kamera na żywo (`getUserMedia` + `BarcodeDetector`) albo zdjęcie kodu.
 * Zdjęcie to jedyna droga w Cordovie: WebView nie ma `BarcodeDetector`, a aparat otwiera
 * natywny wybór pliku (`capture`), więc nie potrzeba pluginu kamery ani uprawnienia CAMERA.
 */
import { QBtn, QDialog, QIcon, useFilePicker } from 'quasar'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'scanned', value: string): void
}>()

const video = ref<HTMLVideoElement | null>(null)
const live = ref(false)
const decoding = ref(false)
const error = ref('')
let stream: MediaStream | null = null
let timer: number | null = null

const canScanLive = (): boolean =>
  typeof navigator !== 'undefined' && 'mediaDevices' in navigator && 'BarcodeDetector' in window

const stop = (): void => {
  if (timer != null) {
    window.clearInterval(timer)
    timer = null
  }
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
  live.value = false
}

const accept = (value: string): void => {
  const code = value.trim()
  if (!code) return
  emit('scanned', code)
  emit('update:modelValue', false)
}

const decodePhoto = async (file: File): Promise<void> => {
  error.value = ''
  decoding.value = true
  try {
    const { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } = await import('@zxing/library')
    const image = await createImageBitmap(file)
    const scale = Math.min(1, 1024 / Math.max(image.width, image.height))
    const width = Math.round(image.width * scale)
    const height = Math.round(image.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Brak kontekstu canvas')
    context.drawImage(image, 0, 0, width, height)
    image.close()
    const pixels = context.getImageData(0, 0, width, height).data
    const luminance = new Uint8ClampedArray(width * height)
    for (let i = 0, p = 0; i < luminance.length; i++, p += 4) {
      luminance[i] = ((pixels[p] ?? 0) * 299 + (pixels[p + 1] ?? 0) * 587 + (pixels[p + 2] ?? 0) * 114) / 1000
    }
    const reader = new QRCodeReader()
    const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminance, width, height)))
    accept(reader.decode(bitmap).getText())
  } catch {
    error.value = 'Nie udało się odczytać kodu ze zdjęcia. Spróbuj jeszcze raz.'
  } finally {
    decoding.value = false
  }
}

const { openFilePicker } = useFilePicker({
  accept: 'image/*',
  capture: 'environment',
  onChange: (files) => {
    const file = files[0]
    if (file) void decodePhoto(file)
  },
})

const start = async (): Promise<void> => {
  error.value = ''
  stop()
  if (!canScanLive()) return
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    await nextTick()
    if (video.value) {
      video.value.srcObject = stream
      await video.value.play()
    }
    live.value = true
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
        const value = codes[0]?.rawValue ?? ''
        if (value.trim()) accept(value)
      } catch {
        /* kolejna klatka */
      }
    }, 400)
  } catch {
    // Kamera zablokowana albo jej brak — zostaje zdjęcie kodu.
    stop()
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
      <video
        v-show="live"
        ref="video"
        playsinline
        muted
        class="full-width"
        style="border-radius: 8px; min-height: 200px"
      />
      <QBtn
        unelevated
        no-caps
        color="primary"
        class="full-width"
        :label="live ? 'Nie widzę kodu — zrób zdjęcie' : 'Zrób zdjęcie kodu'"
        :loading="decoding"
        data-testid="qr-photo-btn"
        @click="openFilePicker()"
      />
      <div v-if="error" class="text-caption text-warning q-mt-sm">{{ error }}</div>
      <div v-else class="text-caption q-mt-sm">
        {{
          live
            ? 'Skieruj kamerę na kod QR, aby potwierdzić obecność.'
            : 'Zdjęcie kodu zrobi wbudowany aparat telefonu.'
        }}
      </div>
    </div>
  </QDialog>
</template>
