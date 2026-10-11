<template>
<div class="chord">
<div v-if="shape && !failed" ref="el" class="diagram" role="img" :aria-label="'Chwyt ' + chord"></div>
<span v-else class="badge">{{ chord }}</span>
</div>
</template>
<script setup>
import { onMounted, ref } from 'vue'
import chords from '../data/chords.json'
const props = defineProps({ chord: String })
const el = ref(null)
const shape = chords[props.chord]
const failed = ref(false)
onMounted(async () => {
  if (!shape || !el.value) return
  try {
    // Import dynamiczny: padnięty silnik nie kładzie strony, zostaje badge z nazwą.
    const { SVGuitarChord } = await import('svguitar')
    // Kształt (palce/poprzeczki) należy do .chord(), wygląd do .configure().
    new SVGuitarChord(el.value)
      .chord({ ...shape, title: props.chord })
      .configure({ strings: 6, frets: 4, position: 1, color: '#35444C', titleFontSize: 28 })
      .draw()
  } catch {
    failed.value = true
  }
})
</script>
<style>
.chord{display:flex;flex-direction:column;align-items:center}
.diagram{width:96px}
.diagram svg{width:100%;height:auto;display:block}
</style>
