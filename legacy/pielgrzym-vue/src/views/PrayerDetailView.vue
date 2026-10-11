<template>
<div v-if="prayer">
<p class="eyebrow">{{ prayer.category }}</p>
<h1 class="page-title">{{ prayer.title }}</h1>
<div class="card"><p class="pre">{{ prayer.text }}</p></div>
<div class="btn-row">
<button class="btn" :class="{ active: isFav }" @click="lib.toggleFav(prayer.id)">
<span class="material-symbols-outlined">{{ isFav ? 'favorite' : 'favorite_border' }}</span>{{ isFav ? 'W ulubionych' : 'Dodaj do ulubionych' }}
</button>
<button class="btn" @click="share"><span class="material-symbols-outlined">share</span>Udostępnij</button>
</div>
<router-link to="/modlitwa" class="back-link"><span class="material-symbols-outlined">arrow_back</span>Wróć do Strefy Ducha</router-link>
</div>
<div v-else class="empty">Nie znaleziono modlitwy. <router-link to="/modlitwa" class="back-link">Modlitwa</router-link></div>
</template>
<script setup>
import { computed } from 'vue'
import prayers from '../data/prayers.json'
import { useLibraryStore } from '../stores/library.js'
const props = defineProps({ id: String })
const lib = useLibraryStore()
const prayer = computed(() => prayers.find(p => p.id === props.id))
const isFav = computed(() => lib.favs.includes(props.id))
const share = async () => {
  if (!prayer.value) return
  const data = { title: prayer.value.title, text: `${prayer.value.title}\n\n${prayer.value.text}` }
  try {
    if (navigator.share) await navigator.share(data)
    else {
      await navigator.clipboard.writeText(data.text)
      alert('Skopiowano tekst modlitwy.')
    }
  } catch { /* anulowano */ }
}
</script>
