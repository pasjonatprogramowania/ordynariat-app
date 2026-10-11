<template>
<div v-if="!plan" class="loading">Ładowanie…</div>
<div v-else-if="event">
<p class="eyebrow">{{ event.place }}</p>
<h1 class="page-title">{{ event.title }}</h1>
<div class="card">
<div class="meta-row"><span class="material-symbols-outlined">schedule</span><span><b>Godzina:</b> {{ event.time }}<span v-if="event.end"> - {{ event.end }}</span></span></div>
<div class="meta-row"><span class="material-symbols-outlined">location_on</span><span><b>Miejsce:</b> {{ event.place }}</span></div>
<p v-if="event.address" class="item-sub">{{ event.address }}</p>
</div>
<div v-if="event.desc" class="card">
<h2>Opis i wskazania</h2>
<p>{{ event.desc }}</p>
<ul v-if="event.tips?.length" class="tips">
<li v-for="t in event.tips" :key="t">{{ t }}</li>
</ul>
</div>
<div v-if="event.groups?.length" class="card">
<h2>Logistyka grup</h2>
<div class="chip-row"><span v-for="g in event.groups" :key="g.name" class="chip">{{ g.name }} · {{ g.sector }}</span></div>
</div>
<div v-if="event.contact" class="card">
<h2>Osoba kontaktowa</h2>
<div class="contact-row"><span class="material-symbols-outlined">call</span>
<div><p><b>{{ event.contact.name }}</b> — {{ event.contact.role }}</p>
<a class="btn-link" :href="'tel:' + event.contact.phone.replace(/\s/g, '')"><span class="material-symbols-outlined">call</span>Kontakt</a></div>
</div>
</div>
<div class="btn-row">
<a v-if="event.lat" class="btn" target="_blank" rel="noopener" :href="navUrl"><span class="material-symbols-outlined">navigation</span>Nawiguj</a>
<router-link to="/plan" class="back-link"><span class="material-symbols-outlined">arrow_back</span>Wróć do planu</router-link>
</div>
</div>
<div v-else class="empty">Nie znaleziono wydarzenia. <router-link to="/plan" class="back-link">Plan</router-link></div>
</template>
<script setup>
import { computed, onMounted } from 'vue'
import { useLibraryStore } from '../stores/library.js'
const props = defineProps({ id: String })
const lib = useLibraryStore()
const plan = computed(() => lib.plan)
onMounted(() => lib.ensurePlan())
const event = computed(() => (plan.value ?? []).flatMap(d => d.events).find(e => e.id === props.id))
const navUrl = computed(() => event.value ? `https://www.openstreetmap.org/directions?to=${event.value.lat},${event.value.lng}` : '#')
</script>
