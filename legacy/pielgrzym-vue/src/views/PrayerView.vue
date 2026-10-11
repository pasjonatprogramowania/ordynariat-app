<template>
<p class="eyebrow">Strefa Ducha</p>
<h1 class="page-title">Modlitwa</h1>
<div class="card">
<h2>Inspiracja na dziś</h2>
<p class="quote">„Niech twoje życie mówi głośniej o Bogu niż twoje usta.”</p>
</div>
<h2>Kategorie modlitw</h2>
<div class="list">
<router-link v-for="p in prayers" :key="p.id" :to="'/modlitwa/' + p.id" class="list-item">
<div class="item-head"><h3 class="item-title">{{ p.title }}</h3><span class="tag">{{ p.category }}</span></div>
<p v-if="p.sub" class="item-sub">{{ p.sub }}</p>
</router-link>
</div>
</template>
<script setup>import prayers from '../data/prayers.json'</script>
<style>h3.item-title { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0; }
.quote { font-size: 16px; line-height: 24px; font-style: italic; margin: 0; }</style>
