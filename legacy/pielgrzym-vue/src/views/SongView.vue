<template>
<div v-if="!songs" class="loading">Ładowanie…</div>
<div v-else-if="song">
<p class="eyebrow">Śpiewnik · Gitara</p>
<h1 class="page-title">{{ song.title }}</h1>
<div class="meta-row"><span class="material-symbols-outlined">person</span><span>Autor sł.: <b>{{ song.author || 'tradycyjna' }}</b></span></div>
<div class="meta-row"><span class="material-symbols-outlined">sell</span><span>Kategoria: <b>{{ song.category }}</b></span></div>
<div v-if="song.tags?.length" class="chip-row"><span v-for="t in song.tags" :key="t" class="chip">#{{ t }}</span></div>
<div class="card diagrams"><ChordDiagram v-for="c in uniqueChords" :key="c" :chord="c" /></div>
<div class="list lines" :style="{ fontSize: fontSize + 'px' }">
<div v-for="(l,i) in song.lines" :key="i" class="song-line"><span>{{ l.text }}</span><b>{{ l.chords }}</b></div>
</div>
<div class="btn-row">
<router-link to="/spiewnik" class="btn"><span class="material-symbols-outlined">list</span>Spis treści</router-link>
<button class="btn" @click="copy"><span class="material-symbols-outlined">content_copy</span>{{ copied ? 'Skopiowano!' : 'Kopiuj' }}</button>
<button class="btn" @click="fontSize = fontSize >= 20 ? 14 : fontSize + 2"><span class="material-symbols-outlined">format_size</span>A{{ fontSize >= 20 ? '−' : '+' }}</button>
</div>
<router-link to="/spiewnik" class="back-link"><span class="material-symbols-outlined">arrow_back</span>Wróć do śpiewnika</router-link>
</div>
<div v-else class="empty">Nie znaleziono pieśni. <router-link to="/spiewnik" class="back-link">Śpiewnik</router-link></div>
</template>
<script setup>
import { computed, onMounted, ref } from 'vue'
import { useLibraryStore } from '../stores/library.js'
import ChordDiagram from '../components/ChordDiagram.vue'
const props = defineProps({ id: String })
const lib = useLibraryStore()
const songs = computed(() => lib.songs)
onMounted(() => lib.ensureSongs())
const song = computed(() => (songs.value ?? []).find(s => s.id === props.id))
const uniqueChords = computed(() => [...new Set((song.value?.lines ?? []).flatMap(l => l.chords.split(/\s+/)).filter(Boolean))])
const fontSize = ref(14)
const copied = ref(false)
const copy = async () => {
  if (!song.value) return
  try {
    await navigator.clipboard.writeText(song.value.lines.map(l => `${l.text} [${l.chords}]`).join('\n'))
    copied.value = true
    setTimeout(() => (copied.value = false), 2000)
  } catch { /* brak schowka */ }
}
</script>
