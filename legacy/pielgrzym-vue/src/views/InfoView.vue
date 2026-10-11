<template>
<p class="eyebrow">Ordynariat Polowy</p>
<h1 class="page-title">{{ title }}</h1>

<div v-if="$route.path === '/profil'">
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">person</span>
<div><p><b>Jan Pielgrzym</b></p><p class="item-sub">Grupa Żółta · Sektor A · identyfikator P-0142</p></div>
</div></div>
<div class="card"><p>Kwatera: Szkoła Podstawowa nr 2, Otwock. Opiekun grupy: Jan Kowalski.</p></div>
</div>

<div v-else-if="$route.path === '/aktualnosci'">
<div class="card" v-for="n in news" :key="n.title"><p class="eyebrow">{{ n.date }}</p><p><b>{{ n.title }}</b></p><p>{{ n.text }}</p></div>
</div>

<div v-else-if="$route.path === '/dokumenty'">
<div class="list">
<div v-for="d in docs" :key="d.name" class="list-item"><div class="item-head"><h3 class="item-title">{{ d.name }}</h3><span class="tag">PDF</span></div>
<p class="item-sub">{{ d.desc }}</p></div>
</div>
<div class="card"><p>Wydruk do odbioru u koordynatora grupy przed wymarszem.</p></div>
</div>

<div v-else-if="$route.path === '/ustawienia'">
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">dark_mode</span>
<div><p><b>Motyw {{ prefs.theme === 'light' ? 'jasny' : 'ciemny' }}</b></p>
<button class="btn" @click="prefs.toggleTheme()">Przełącz motyw</button></div>
</div></div>
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">format_size</span>
<div><p><b>Duży tekst: {{ prefs.bigText ? 'włączony' : 'wyłączony' }}</b></p>
<button class="btn" @click="prefs.toggleBigText()">Przełącz rozmiar</button></div>
</div></div>
</div>

<div v-else class="card"><p>{{ $route.meta.text }}</p></div>
</template>
<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { usePrefsStore } from '../stores/prefs.js'
const route = useRoute()
const prefs = usePrefsStore()
const title = computed(() => route.meta.title ?? 'Informacje')
const news = [
  { date: '15 sierpnia', title: 'Wymarsz zgodnie z planem', text: 'Zbiórka grup o 09:00 na Placu Katedralnym. Pamiętaj o identyfikatorze i wodzie.' },
  { date: '14 sierpnia', title: 'Odbiór pakietów', text: 'Pakiety pielgrzyma do odbioru u koordynatorów grup do godziny 20:00.' },
  { date: '13 sierpnia', title: 'Próba scholi', text: 'Próba Grupy Muzycznej po Mszy wieczornej w Katedrze Polowej.' },
]
const docs = [
  { name: 'Regulamin pielgrzymki', desc: 'Zasady marszu, bezpieczeństwo i porządek dnia.' },
  { name: 'Karta uczestnika', desc: 'Dane osobowe, kontakt ICE i informacje medyczne.' },
  { name: 'Zgoda RODO', desc: 'Zgoda na przetwarzanie danych i wizerunku.' },
]
</script>
<style>h3.item-title { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0; }</style>
