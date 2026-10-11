<template>
<div v-if="!songs" class="loading">Ładowanie…</div>
<div v-else>
<div class="search-wrap">
<span class="material-symbols-outlined">search</span>
<input v-model="q" placeholder="Szukaj pieśni, kategorii…" class="search-input" type="text" />
</div>
<div class="list">
<router-link v-for="s in filtered" :key="s.id" :to="'/spiewnik/' + s.id" class="list-item">
<div class="item-head">
<h2 class="item-title">{{ s.title }}</h2>
<span v-if="s.category" class="tag">{{ s.category }}</span>
</div>
<p class="item-sub">{{ s.lines[0]?.text }}</p>
<div class="chip-row"><span class="chip">{{ firstChords(s) }}</span></div>
</router-link>
</div>
<div v-if="!filtered.length" class="empty">Brak wyników dla "{{ q }}".</div>
</div>
</template>
<script setup>
import { computed, onMounted, ref } from 'vue'
import { useLibraryStore } from '../stores/library.js'
const lib = useLibraryStore()
const songs = computed(() => lib.songs)
const q = ref('')
onMounted(() => lib.ensureSongs())
const filtered = computed(() => {
  const needle = q.value.trim().toLowerCase()
  if (!needle) return songs.value ?? []
  return (songs.value ?? []).filter((s) =>
    [s.title, s.category ?? '', s.lines[0]?.text ?? ''].join(' ').toLowerCase().includes(needle),
  )
})
const firstChords = (s) => [...new Set(s.lines.map(l => l.chords).join(' ').split(/\s+/))].slice(0,4).join(' ')
</script>
