<template>
<TopBar @menu="open = true" />
<div v-if="open" class="only-mobile"><Drawer @close="open = false" /></div>
<div class="shell">
<div class="side only-desktop"><Drawer permanent /></div>
<main class="wrap"><router-view /></main>
</div>
<BottomNav class="only-mobile" />
</template>
<script setup>
import { ref } from 'vue'
import TopBar from './components/TopBar.vue'
import BottomNav from './components/BottomNav.vue'
import Drawer from './components/Drawer.vue'
const open = ref(false)
</script>
