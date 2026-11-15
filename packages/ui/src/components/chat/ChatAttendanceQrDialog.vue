<script setup lang="ts">
/** Kod QR sprawdzenia obecności (Z-24): sztab wyświetla i drukuje jeden kod dla wszystkich. */
import { QBtn, QDialog } from 'quasar'
import qrcode from 'qrcode-generator'
import { computed } from 'vue'

const props = defineProps<{ modelValue: boolean; title: string; token: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void }>()

const image = computed(() => {
  if (!props.token) return ''
  const qr = qrcode(0, 'M')
  qr.addData(props.token)
  qr.make()
  return qr.createDataURL(6, 4)
})

const print = (): void => {
  if (!image.value) return
  const win = window.open('', '_blank', 'width=420,height=620')
  if (!win) return
  const title = props.title.replace(/[<>&"]/g, '')
  win.document.write(
    '<html lang="pl"><head><meta charset="utf-8">' +
      `<title>${title}</title></head>` +
      '<body style="text-align:center;font-family:Poppins,sans-serif">' +
      `<h2 style="font-size:18px">${title}</h2>` +
      `<img src="${image.value}" alt="Kod QR obecności" style="width:320px;height:320px">` +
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
    <div class="bg-white q-pa-md text-center" style="width: min(92vw, 360px); border-radius: 12px">
      <div class="text-subtitle1 q-mb-sm">{{ title }}</div>
      <img
        v-if="image"
        :src="image"
        alt="Kod QR obecności"
        class="full-width"
        data-testid="attendance-qr-image"
      />
      <div class="text-caption text-grey-8 q-mt-sm">
        Wydrukuj kod i powieś go przy wejściu — obecność potwierdza zeskanowanie tego kodu.
      </div>
      <div class="row justify-end q-gutter-x-sm q-mt-md">
        <QBtn flat no-caps label="Zamknij" @click="emit('update:modelValue', false)" />
        <QBtn
          unelevated
          no-caps
          color="primary"
          icon="mdi-printer"
          label="Drukuj"
          data-testid="attendance-qr-print"
          @click="print"
        />
      </div>
    </div>
  </QDialog>
</template>
