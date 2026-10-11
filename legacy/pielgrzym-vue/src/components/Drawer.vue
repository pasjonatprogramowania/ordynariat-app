<template>
<div v-if="!permanent" class="drawer-mask" @click="$emit('close')"></div>
<aside class="drawer" :class="{ permanent }">
<h2>Menu Instytucjonalne</h2>
<nav>
<router-link to="/profil" @click="$emit('close')">
<span class="material-symbols-outlined">person</span><span>Profil Pielgrzyma</span>
</router-link>
<router-link to="/aktualnosci" @click="$emit('close')">
<span class="material-symbols-outlined">campaign</span><span>Aktualności</span>
</router-link>
<router-link to="/dokumenty" @click="$emit('close')">
<span class="material-symbols-outlined">description</span><span>Dokumenty</span>
</router-link>
<router-link to="/kontakt" @click="$emit('close')">
<span class="material-symbols-outlined">contact_support</span><span>Kontakt</span>
</router-link>
<hr />
<router-link to="/ustawienia" @click="$emit('close')">
<span class="material-symbols-outlined">settings</span><span>Ustawienia</span>
</router-link>
<button class="drawer-link" @click="logout">
<span class="material-symbols-outlined">logout</span><span>Wyloguj</span>
</button>
</nav>
</aside>
</template>
<script setup>
import { useRouter } from 'vue-router'
defineProps({ permanent: Boolean })
const emit = defineEmits(['close'])
const router = useRouter()
// Aplikacja w pełni lokalna: "wylogowanie" = wyczyszczenie danych urządzenia.
const logout = () => {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('pielgrzym:'))
      .forEach((k) => localStorage.removeItem(k))
  } catch {
    /* brak localStorage */
  }
  emit('close')
  router.push('/plan').then(() => location.reload())
}
</script>
