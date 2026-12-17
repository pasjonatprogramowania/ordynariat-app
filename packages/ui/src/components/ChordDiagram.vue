<script setup lang="ts">
/**
 * Diagram chwytu - domyślnie gitarowy (6 strun); instrument steruje rodzic,
 * więc wszystkie diagramy na ekranie przełączają się razem.
 * Renderowany biblioteką `svguitar`; własny renderer jest wykluczony (ADR-0015).
 * Nieznany chwyt dostaje etykietę tekstową zamiast pustego miejsca.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { QChip, useQuasar } from 'quasar'
import { SVGuitarChord } from 'svguitar'
import { describeChord, fitFretWindow, ukuleleShape } from '../chords.js'
import type { Barre, Finger } from 'svguitar'

type Instrument = 'guitar' | 'ukulele'

const props = withDefaults(
  defineProps<{
    /** Nazwa chwytu, np. `D` - trafia w podpis diagramu. */
    chord: string
    /** Palce w formacie `chords.json`: [struna, próg], gdzie `'x'` to struna martwa. */
    fingers?: Finger[]
    /** Podpórki (barrés) w formacie `chords.json`. */
    barres?: Barre[]
    /** Instrument rysowany na diagramie; stan trzyma rodzic. */
    instrument?: Instrument
  }>(),
  { instrument: 'guitar', fingers: undefined, barres: undefined },
)

const emit = defineEmits<{ toggle: [] }>()

const $q = useQuasar()
const el = ref<HTMLElement | null>(null)
const failed = ref(false)
const instrument = computed(() => props.instrument)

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

/** Liczba progów na diagramie; chwyty wyżej przesuwają okno (`fitFretWindow`). */
const FRETS = 4

let instance: SVGuitarChord | null = null

function draw() {
  if (!el.value) return
  instance?.remove()
  instance = null
  if (!fingers.value?.length) return
  try {
    const fit = fitFretWindow(fingers.value, barres.value ?? [], FRETS)
    instance = new SVGuitarChord(el.value)
    instance.chord({
      fingers: fit.fingers,
      barres: fit.barres,
      title: title.value,
    })
    instance.configure({
      strings: instrument.value === 'ukulele' ? 4 : 6,
      frets: FRETS,
      position: fit.position,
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
  <div class="text-center utd-chord-diagram-item" :class="`utd-chord-diagram-item--${instrument}`">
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
      class="cursor-pointer utd-chord-diagram-hit"
      :title="hint"
      :aria-label="`${title}. ${hint}`"
      @click="emit('toggle')"
      @keydown.enter.prevent="emit('toggle')"
      @keydown.space.prevent="emit('toggle')"
    >
      <div
        v-if="hasShape && !failed"
        ref="el"
        role="img"
        data-testid="chord-diagram"
        :data-chord="title"
        class="utd-chord-diagram"
        :class="`utd-chord-diagram--${instrument}`"
        :aria-label="`Chwyt ${title}`"
      />
      <QChip v-else square color="primary" data-testid="chord-fallback" :data-chord="title" :label="title" />
    </div>
  </div>
</template>

<style scoped>
/*
 * Cel dotykowy 44x44 px (AGENTS § 14) jest na przycisku, nie na rysunku: rysunek
 * jest o połowę mniejszy (issue #435), a obszar kliknięcia ma co najmniej 44 px.
 */
.utd-chord-diagram-hit {
  min-width: 44px;
  min-height: 44px;
}
/*
 * Responsywność: svguitar nie ma opcji width/height (ChordSettings ich nie
 * definiuje, a rozmiar SVG jest liczony z układu strun/progów), więc skalowanie
 * odbywa się w CSS. Element diagramu ma `width: 100%` i `max-width` nie mniejszy
 * niż cel dotykowy, dzięki czemu wiersz w SongView (`row q-gutter-md`) zawija
 * się i jest wyśrodkowany. Rysunek ma własny `max-width`: gitara 28-48 px,
 * ukulele 21-36 px (dotychczas 56-96 i 42-72 px). SVG wypełnia wrapper
 * (`width: 100%`), a `height: auto` zachowuje proporcje diagramu.
 */
.utd-chord-diagram-item {
  width: 100%;
  max-width: clamp(44px, 9vw, 48px);
}
.utd-chord-diagram-item--ukulele {
  max-width: 44px;
}
.utd-chord-diagram {
  width: 100%;
  max-width: clamp(28px, 9vw, 48px);
  margin: 0 auto;
}
.utd-chord-diagram-item--ukulele .utd-chord-diagram {
  max-width: clamp(21px, 6.75vw, 36px);
}
.utd-chord-diagram :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
  margin: 0 auto;
}
</style>
