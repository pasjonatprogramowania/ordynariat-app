<template>
<h1 class="page-title">Kontakt i wsparcie</h1>
<h2>Opiekunowie</h2>
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">phone</span>
<div><p><b>Jan Kowalski</b> — Główny koordynator trasy. Dostępny 8:00–20:00.</p>
<a class="btn-link" href="tel:+48000000000"><span class="material-symbols-outlined">call</span>Zadzwoń</a></div>
</div></div>
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">medical_services</span>
<div><p><b>Anna Nowak</b> — Opieka medyczna. Kontakt tylko w nagłych wypadkach.</p>
<a class="btn-link" href="tel:+48000000000"><span class="material-symbols-outlined">call</span>Zadzwoń</a></div>
</div></div>
<h2>Duchowni</h2>
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">church</span>
<div><p><b>Ks. Tomasz Wiśniewski</b> — Kapelan Grupy Żółtej. Spowiedź na postojach i w trakcie marszu.</p>
<a class="btn-link" href="tel:+48000000000"><span class="material-symbols-outlined">call</span>Kontakt</a></div>
</div></div>
<div class="card"><div class="contact-row"><span class="material-symbols-outlined">menu_book</span>
<div><p><b>O. Marek Lewicki</b> — Ojciec Duchowny. Konferencje i wsparcie duchowe.</p>
<a class="btn-link" href="tel:+48000000000"><span class="material-symbols-outlined">call</span>Kontakt</a></div>
</div></div>
<h2>Grupy komunikacyjne</h2>
<div class="card" v-for="g in groups" :key="g.name"><div class="contact-row"><span class="material-symbols-outlined">forum</span>
<div><p><b>{{ g.name }}</b> — {{ g.desc }}</p>
<button class="btn-link" @click="copy(g)"><span class="material-symbols-outlined">content_copy</span>{{ copied === g.name ? 'Skopiowano!' : 'Dołącz' }}</button></div>
</div></div>
</template>
<script setup>
import { ref } from 'vue'
const groups = [
  { name: 'Grupa Główna (Ogólna)', desc: 'Najważniejsze ogłoszenia, zmiany w planie i komunikaty od organizatorów.' },
  { name: 'Grupa Muzyczna', desc: 'Informacje dla śpiewających i grających. Próby, teksty pieśni.' },
  { name: 'Kierowanie Ruchem', desc: 'Dla służb porządkowych i zabezpieczających trasę.' },
]
const copied = ref('')
const copy = async (g) => {
  try {
    await navigator.clipboard.writeText(g.name)
    copied.value = g.name
    setTimeout(() => (copied.value = ''), 2000)
  } catch { /* brak schowka */ }
}
</script>
