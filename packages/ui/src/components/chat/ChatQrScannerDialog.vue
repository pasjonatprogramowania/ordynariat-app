<script setup lang="ts">
/**
 * Skaner QR (Z-24 / ADR-0054): po otwarciu prosi o uprawnienie kamery (`getUserMedia`)
 * i dekoduje obraz przez natywny `BarcodeDetector` lub fallback `@zxing/library` na canvas.
 * Zdjęcie kodu pozostaje niezawodnym fallbackiem bez kamery na żywo.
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

const hasCameraApi = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'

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
  stop()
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

const startZxingLoop = async (): Promise<void> => {
  const { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } = await import('@zxing/library')
  const reader = new QRCodeReader()
  const canvas = document.createElement('canvas')
  timer = window.setInterval(() => {
    const el = video.value
    if (!el || el.readyState < 2 || !el.videoWidth || !el.videoHeight) return
    const scale = Math.min(1, 640 / Math.max(el.videoWidth, el.videoHeight))
    const width = Math.round(el.videoWidth * scale)
    const height = Math.round(el.videoHeight * scale)
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(el, 0, 0, width, height)
    const pixels = ctx.getImageData(0, 0, width, height).data
    const luminance = new Uint8ClampedArray(width * height)
    for (let i = 0, p = 0; i < luminance.length; i++, p += 4) {
      luminance[i] = ((pixels[p] ?? 0) * 299 + (pixels[p + 1] ?? 0) * 587 + (pixels[p + 2] ?? 0) * 114) / 1000
    }
    try {
      const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminance, width, height)))
      const value = reader.decode(bitmap).getText()
      if (value.trim()) accept(value)
    } catch {
      /* kolejna klatka */
    }
  }, 350)
}

const start = async (): Promise<void> => {
  error.value = ''
  stop()
  if (!hasCameraApi()) return
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    live.value = true
    await nextTick()
    if (video.value) {
      video.value.srcObject = stream
      await video.value.play().catch(() => undefined)
    }
    if ('BarcodeDetector' in window) {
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
      }, 350)
    } else {
      await startZxingLoop()
    }
  } catch {
    // Brak uprawnień kamery lub urządzenia — zostaje zdjęcie kodu.
    error.value = 'Brak dostępu do kamery — zezwól przeglądarce albo zrób zdjęcie kodu.'
    stop()
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) void start()
    else stop()
  },
  { immediate: true },
)

onBeforeUnmount(stop)
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)">
    <div class="bg-dark text-white q-pa-md" style="width: min(92vw, 380px); border-radius: 16px">
      <div class="row items-center justify-between q-mb-sm">
        <div class="row items-center q-gutter-x-xs">
          <QIcon name="mdi-qrcode-scan" size="22px" />
          <span class="text-subtitle1 text-weight-bold">Skanuj kod QR</span>
        </div>
        <QBtn
          flat
          round
          icon="mdi-close"
          aria-label="Zamknij"
          style="min-width: 44px; min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
      </div>
      <video
        v-show="live"
        ref="video"
        playsinline
        muted
        class="full-width q-mb-sm"
        data-testid="qr-scanner-video"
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
        style="min-height: 44px"
        @click="openFilePicker()"
      />
      <div v-if="error" class="text-body2 text-warning q-mt-sm" data-testid="qr-scanner-error">
        {{ error }}
      </div>
      <div v-else class="text-body2 q-mt-sm">
        {{
          live
            ? 'Skieruj kamerę na kod QR (z symbolem „.” w autobusie), aby potwierdzić obecność.'
            : 'Zdjęcie kodu zrobi wbudowany aparat telefonu.'
        }}
      </div>
    </div>
  </QDialog>
</template>
