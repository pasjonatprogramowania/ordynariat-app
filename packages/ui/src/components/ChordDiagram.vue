<script setup lang="ts">
/**
 * Diagram chwytu gitarowego - renderowany biblioteką `svguitar`.
 * Własny renderer diagramów jest wykluczony (ADR-0015: zero własnego renderera).
 * Nieznany chwyt dostaje etykietę tekstową zamiast pustego miejsca.
 *
 * Styl wyłącznie z Quasara - zero własnych reguł CSS.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { QChip, morph } from 'quasar'
import { SVGuitarChord } from 'svguitar'
import { describeChord } from '../chords.js'
import type { Barre, Finger } from 'svguitar'

const props = defineProps<{
  /** Nazwa chwytu, np. `D` - trafia w podpis diagramu. */
  chord: string
  /** Palce w formacie `chords.json`: [struna, próg], gdzie `'x'` to struna martwa. */
  fingers?: Finger[]
  /** Podpórki (barrés) w formacie `chords.json`. */
  barres?: Barre[]
}>()

const el = ref<HTMLElement | null>(null)
const failed = ref(false)
const zoomed = ref(false)

const description = computed(() => describeChord(props.chord))

const zoomStyle = computed(() =>
  zoomed.value ? 'transform: scale(1.6); transform-origin: center; position: relative; z-index: 2000' : '',
)

let instance: SVGuitarChord | null = null

/** Powiększenie diagramu na dotyk/klawiaturę - morph z dokumentacji Quasara. */
function toggleZoom(): void {
  if (!el.value || failed.value) return
  morph({
    from: el.value,
    onToggle: () => (zoomed.value = !zoomed.value),
    duration: 300,
  })
}

function draw() {
  if (!el.value) return
  instance?.remove()
  instance = null
  failed.value = false
  try {
    instance = new SVGuitarChord(el.value)
    instance.chord({
      fingers: props.fingers ?? [],
      barres: props.barres ?? [],
      title: description.value?.name ?? props.chord,
    })
    instance.configure({
      strings: 6,
      frets: 4,
      position: 1,
      color: '#35444C',
      titleFontSize: 28,
    })
    instance.draw()
  } catch {
    failed.value = true
  }
}

onMounted(draw)
watch(() => [props.chord, props.fingers, props.barres], draw, { deep: true })
onBeforeUnmount(() => {
  instance?.remove()
  instance = null
})
</script>

<template>
  <div class="text-center">
    <div
      v-if="fingers && !failed"
      ref="el"
      role="img"
      tabindex="0"
      class="cursor-pointer"
      :style="zoomStyle"
      :aria-label="`Chwyt ${description?.name ?? chord}`"
      @click="toggleZoom"
      @keydown.enter.prevent="toggleZoom"
      @keydown.space.prevent="toggleZoom"
    />
    <QChip v-else square color="primary" :label="description?.name ?? chord" />
    <div v-if="description?.notes.length" class="text-caption text-grey-7 q-mt-xs">
      {{ description.notes.join(' · ') }}
    </div>
  </div>
</template>
