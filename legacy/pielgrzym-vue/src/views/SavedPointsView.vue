<template>
<p class="eyebrow">Zapisane miejsca i atrakcje na Twojej trasie</p>
<h1 class="page-title">Lista dodanych punktów ({{ lib.points.length }})</h1>
<div class="list">
<div v-for="p in lib.points" :key="p.id" class="list-item">
<div class="item-head"><h3 class="item-title">{{ p.title }}</h3><span v-if="p.dist" class="tag">{{ p.dist }}</span></div>
<p class="item-sub">{{ p.desc }}</p>
<div class="chip-row">
<a class="btn-link" target="_blank" rel="noopener" :href="`https://www.openstreetmap.org/directions?to=${p.lat},${p.lng}`"><span class="material-symbols-outlined">navigation</span>Nawiguj</a>
<button class="btn-link danger" @click="lib.removePoint(p.id)"><span class="material-symbols-outlined">delete</span>Usuń</button>
</div>
</div>
</div>
<div v-if="!lib.points.length" class="empty">Brak zapisanych punktów. Dodaj je z mapy.</div>
<router-link to="/mapa" class="back-link"><span class="material-symbols-outlined">arrow_back</span>Wróć do mapy</router-link>
</template>
<script setup>
import { useLibraryStore } from '../stores/library.js'
const lib = useLibraryStore()
</script>
<style>h3.item-title { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0; }</style>
