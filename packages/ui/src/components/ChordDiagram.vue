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
import { describeChord, ukuleleShape } from '../chords.js'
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

let instance: SVGuitarChord | null = null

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
        class="utd-chord-diagram"
        :class="`utd-chord-diagram--${instrument}`"
        :aria-label="`Chwyt ${title}`"
      />
      <QChip v-else square color="primary" :label="title" />
    </div>
  </div>
</template>

<style scoped>
.utd-chord-diagram-hit {
  min-height: 44px;
}
/*
 * Responsywność: svguitar nie ma opcji width/height (ChordSettings ich nie
 * definiuje, a rozmiar SVG jest liczony z układu strun/progów), więc skalowanie
 * odbywa się w CSS. Item ma `width: 100%` z płynnym `max-width`, dzięki czemu
 * wiersz diagramów w SongView (`row q-gutter-md`) zawija się: na 360 px
 * mieszczą się co najmniej 2 kolumny, na szerszych więcej. SVG wypełnia
 * wrapper (`width: 100%`), a `height: auto` zachowuje proporcje diagramu.
 * Proporcje gitara/ukulele 4:3 utrzymują ograniczenia max-width (96/72 px).
 */
.utd-chord-diagram-item {
  width: 100%;
  max-width: clamp(56px, 18vw, 96px);
}
.utd-chord-diagram-item--ukulele {
  max-width: clamp(42px, 13.5vw, 72px);
}
.utd-chord-diagram {
  width: 100%;
  max-width: 100%;
  margin: 0 auto;
}
.utd-chord-diagram :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
  margin: 0 auto;
}
</style>
