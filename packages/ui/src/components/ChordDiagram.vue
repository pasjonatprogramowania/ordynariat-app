<script setup lang="ts">
/**
 * Diagram chwytu - domyślnie gitarowy (6 strun), po kliknięciu ukulele (4 struny).
 * Renderowany biblioteką `svguitar`; własny renderer jest wykluczony (ADR-0015).
 * Nieznany chwyt dostaje etykietę tekstową zamiast pustego miejsca.
 *
 * Styl wyłącznie z Quasara - zero własnych reguł CSS.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { QChip, useQuasar } from 'quasar'
import { SVGuitarChord } from 'svguitar'
import { describeChord, ukuleleShape } from '../chords.js'
import type { Barre, Finger } from 'svguitar'

const props = defineProps<{
  /** Nazwa chwytu, np. `D` - trafia w podpis diagramu. */
  chord: string
  /** Palce w formacie `chords.json`: [struna, próg], gdzie `'x'` to struna martwa. */
  fingers?: Finger[]
  /** Podpórki (barrés) w formacie `chords.json`. */
  barres?: Barre[]
}>()

type Instrument = 'guitar' | 'ukulele'

const $q = useQuasar()
const el = ref<HTMLElement | null>(null)
const failed = ref(false)
const instrument = ref<Instrument>('guitar')

const description = computed(() => describeChord(props.chord))
const title = computed(() => description.value?.name ?? props.chord)

/** Na ciemnym tle diagram musi być jasny - atrament marki jest zbyt ciemny. */
const ink = computed(() => ($q.dark.isActive ? '#F2F2F5' : '#35444C'))

const ukulele = computed(() => ukuleleShape(props.chord))
const fingers = computed<Finger[] | undefined>(() =>
  instrument.value === 'ukulele' ? ukulele.value?.fingers : props.fingers,
)
const barres = computed<Barre[] | undefined>(() =>
  instrument.value === 'ukulele' ? ukulele.value?.barres : props.barres,
)
const hasShape = computed(() => Boolean(fingers.value?.length))

const hint = computed(() =>
  instrument.value === 'guitar'
    ? 'Kliknij, aby zobaczyć chwyt na ukulele'
    : 'Kliknij, aby wrócić do chwytu gitarowego',
)

let instance: SVGuitarChord | null = null

/** Przełączenie instrumentu - bez animacji, sam nowy diagram. */
function toggleInstrument(): void {
  instrument.value = instrument.value === 'guitar' ? 'ukulele' : 'guitar'
}

function draw() {
  if (!el.value) return
  instance?.remove()
  instance = null
  if (!fingers.value?.length) return
  try {
    instance = new SVGuitarChord(el.value)
    instance.chord({
      fingers: fingers.value,
      barres: barres.value ?? [],
      title: title.value,
    })
    instance.configure({
      strings: instrument.value === 'ukulele' ? 4 : 6,
      frets: 4,
      position: 1,
      color: ink.value,
      titleFontSize: 28,
    })
    instance.draw()
  } catch {
    failed.value = true
  }
}

onMounted(draw)
watch(
  () => [props.chord, props.fingers, props.barres, instrument.value, ink.value],
  () => {
    failed.value = false
    draw()
  },
  { deep: true, flush: 'post' },
)
onBeforeUnmount(() => {
  instance?.remove()
  instance = null
})
</script>

<template>
  <div class="text-center">
    <div
      v-if="hasShape && !failed"
      class="text-subtitle2 q-mb-xs"
      :class="$q.dark.isActive ? 'text-white' : 'text-accent'"
    >
      {{ title }}
    </div>
    <div
      role="button"
      tabindex="0"
      class="cursor-pointer"
      style="min-height: 44px"
      :title="hint"
      :aria-label="`${title}. ${hint}`"
      @click="toggleInstrument"
      @keydown.enter.prevent="toggleInstrument"
      @keydown.space.prevent="toggleInstrument"
    >
      <div
        v-if="hasShape && !failed"
        ref="el"
        role="img"
        style="min-height: 44px"
        :aria-label="`Chwyt ${title}`"
      />
      <QChip v-else square color="primary" :label="title" />
    </div>
    <div
      v-if="instrument === 'ukulele'"
      class="text-caption q-mt-xs"
      :class="$q.dark.isActive ? 'text-white' : 'text-grey-7'"
    >
      Ukulele
    </div>
  </div>
</template>
