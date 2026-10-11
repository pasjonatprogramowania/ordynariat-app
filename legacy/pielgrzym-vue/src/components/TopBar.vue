<template><header class="top">
<button class="icon-btn menu-btn" @click="$emit('menu')" aria-label="Menu">
<span class="material-symbols-outlined">menu</span>
</button>
<span class="title">{{ title }}</span>
<nav class="top-nav">
<router-link to="/plan">Plan</router-link>
<router-link to="/modlitwa">Modlitwa</router-link>
<router-link to="/spiewnik">Śpiewnik</router-link>
<router-link to="/mapa">Mapa</router-link>
<router-link to="/kontakt">Kontakt</router-link>
</nav>
<router-link class="icon-btn" to="/ustawienia" aria-label="Ustawienia">
<span class="material-symbols-outlined">settings</span>
</router-link>
</header></template>
<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
const route = useRoute()
const titles = {
  '/plan': 'Plan Pielgrzyma',
  '/modlitwa': 'Strefa Ducha',
  '/duch': 'Strefa Ducha',
  '/spiewnik': 'Śpiewnik',
  '/mapa': 'Mapa',
  '/kontakt': 'Kontakt',
}
const title = computed(() => {
  if (route.meta.title) return route.meta.title
  const base = '/' + (route.path.split('/')[1] ?? '')
  return titles[base] ?? 'Ordynariat Polowy'
})
</script>
