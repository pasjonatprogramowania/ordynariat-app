<script setup lang="ts">
/**
 * Kod QR sprawdzenia obecności (ADR-0054): sztab wyświetla i drukuje uniwersalny kod
 * z wartością tekstową kropki `.`, aby działał z każdą naklejką w autobusie.
 */
import { QBtn, QDialog } from 'quasar'
import qrcode from 'qrcode-generator'
import { computed } from 'vue'

const props = defineProps<{ modelValue: boolean; title: string; token: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void }>()

const qrValue = '.'

const image = computed(() => {
  const qr = qrcode(0, 'M')
  qr.addData(qrValue)
  qr.make()
  return qr.createDataURL(6, 4)
})

/** Wartość tokenu trafia do `<style>` okna wydruku tylko jako liczba w rem/px; inaczej wartość zapasowa. */
const TOKEN_VALUE_RE = /^\d*\.?\d+(?:rem|px)$/
/** Kopia wartości z quasar-surfaces.css na wypadek, gdyby dokument nie podał poprawnej liczby. */
const FS_TOKEN_FALLBACK = { '--fs-md': '1rem', '--fs-lg': '1.5rem' }

const print = (): void => {
  if (!image.value) return
  const win = window.open('', '_blank', 'width=420,height=620')
  if (!win) return
  const safeTitle = props.title.replace(/[<>&"]/g, '')
  // Nowe okno nie ma arkusza aplikacji, więc tokeny --fs-* (rem) przenosimy z dokumentu.
  // Okno ma własny korzeń 16 px: wydruk ma stały rozmiar, niezależny od skali czcionki w Ustawieniach.
  const docStyle = getComputedStyle(document.documentElement)
  const tokens = Object.entries(FS_TOKEN_FALLBACK)
    .map(([name, fallback]) => {
      const value = docStyle.getPropertyValue(name).trim()
      return `${name}:${TOKEN_VALUE_RE.test(value) ? value : fallback}`
    })
    .join(';')
  win.document.write(
    '<html lang="pl"><head><meta charset="utf-8">' +
      `<title>${safeTitle}</title><style>:root{${tokens}}</style></head>` +
      '<body style="text-align:center;font-family:Poppins,sans-serif">' +
      `<h2 style="font-size:var(--fs-md)">${safeTitle}</h2>` +
      `<img src="${image.value}" alt="Kod QR obecności" style="width:320px;height:320px">` +
      `<p style="font-size:var(--fs-lg);font-weight:700">${qrValue}</p>` +
      '<p>Zeskanuj kod w aplikacji, aby potwierdzić obecność.</p>' +
      '</body></html>',
  )
  win.document.close()
  win.focus()
  win.print()
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)">
    <div class="bg-white text-dark q-pa-md text-center" style="width: min(92vw, 360px); border-radius: 16px">
      <div class="text-subtitle1 text-weight-bold q-mb-sm">{{ title }}</div>
      <img
        v-if="image"
        :src="image"
        alt="Kod QR obecności"
        class="full-width"
        data-testid="attendance-qr-image"
      />
      <div class="text-h6 text-weight-bold q-mt-xs" data-testid="attendance-qr-value">{{ qrValue }}</div>
      <div class="text-body2 text-grey-8 q-mt-xs">
        Wydrukuj kod i powieś go przy wejściu do autobusu — zeskanowanie kodu (wartość tekstowa „.”)
        potwierdza obecność.
      </div>
      <div class="row justify-end q-gutter-x-sm q-mt-md">
        <QBtn
          flat
          no-caps
          label="Zamknij"
          style="min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
        <QBtn
          unelevated
          no-caps
          color="primary"
          icon="mdi-printer"
          label="Drukuj"
          data-testid="attendance-qr-print"
          style="min-height: 44px"
          @click="print"
        />
      </div>
    </div>
  </QDialog>
</template>
