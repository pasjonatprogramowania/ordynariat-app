<template>
<div v-if="!plan" class="loading">Ładowanie…</div>
<div v-else>
<h1 class="page-title">Plan Pielgrzymki</h1>
<div v-for="d in plan" :key="d.day">
<p v-if="d.route" class="eyebrow">{{ d.route }}</p>
<h2>{{ d.day }}</h2>
<div class="list">
<router-link v-for="e in d.events" :key="e.id" :to="'/plan/' + e.id" class="list-item">
<div class="item-head"><h3 class="item-title">{{ e.time }} - {{ e.title }}</h3></div>
<div class="meta-row"><span class="material-symbols-outlined">location_on</span><span>{{ e.place }}</span></div>
</router-link>
</div>
</div>
<div class="btn-row">
<button class="btn" @click="print"><span class="material-symbols-outlined">picture_as_pdf</span>Pobierz pełny plan (PDF)</button>
</div>
</div>
</template>
<script setup>
import { computed, onMounted } from 'vue'
import { useLibraryStore } from '../stores/library.js'
const lib = useLibraryStore()
const plan = computed(() => lib.plan)
onMounted(() => lib.ensurePlan())
const print = () => window.print()
</script>
<style>h3.item-title { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0; }</style>
