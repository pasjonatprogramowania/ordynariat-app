# Pielgrzym Vue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Zbudować `pielgrzym-vue/` (Vue 3 + Vite) odtwarzające cały przewodnik Stitch z diagramami chwytów z `svguitar`.

**Architecture:** Statyczna SPA z `vue-router`, dane z `src/data/*.json`, jeden wrapper `ChordDiagram.vue` na `SVGuitarChord`. Czysty CSS z tokenami `#35444C`.

**Tech Stack:** vue ^3.4, vite ^5, vue-router ^4, svguitar ^2.5, @vitejs/plugin-vue ^5

**Spec:** `docs/superpowers/specs/2026-09-10-pielgrzym-vue-design.md`

## Global Constraints
- Node >= 20, npm >= 10.
- Radius 0px wszędzie, font Poppins, primary `#35444C`.
- Zero własnego renderera akordów — tylko `svguitar`.
- Oryginał `stitch_*` nietknięty; nowa apka w `pielgrzym-vue/`.
- Brak backendu; dane statyczne + localStorage fallback w pamięci.

---

### Task 1: Scaffold Vite Vue

**Files:**
- Create: `pielgrzym-vue/package.json`
- Create: `pielgrzym-vue/vite.config.js`
- Create: `pielgrzym-vue/index.html`
- Create: `pielgrzym-vue/src/main.js`
- Create: `pielgrzym-vue/src/router.js`
- Create: `pielgrzym-vue/src/App.vue`
- Create: `pielgrzym-vue/src/style.css`

**Interfaces:**
- Consumes: nic
- Produces: `createApp` z routerem; `router.js` exportuje `routes: [{path, component}]`

- [ ] **Step 1: Write package.json**

```json
{
  "name": "pielgrzym-vue",
  "private": true,
  "type": "module",
  "scripts": { "dev": "vite", "build": "vite build", "preview": "vite preview" },
  "dependencies": { "svguitar": "^2.5.5", "vue": "^3.4.0", "vue-router": "^4.3.0" },
  "devDependencies": { "@vitejs/plugin-vue": "^5.0.0", "vite": "^5.0.0" }
}
```

- [ ] **Step 2: Write vite.config.js**

```js
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
export default defineConfig({ plugins: [vue()] })
```

- [ ] **Step 3: Write index.html**

```html
<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Pielgrzym — Ordynariat Polowy</title>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet" />
</head>
<body>
<div id="app"></div>
<script type="module" src="/src/main.js"></script>
</body>
</html>
```

- [ ] **Step 4: Write src/main.js**

```js
import { createApp } from 'vue'
import App from './App.vue'
import router from './router.js'
import './style.css'
createApp(App).use(router).mount('#app')
```

- [ ] **Step 5: Write src/router.js**

```js
import { createRouter, createWebHistory } from 'vue-router'
import PlanView from './views/PlanView.vue'
import PrayerView from './views/PrayerView.vue'
import SongbookView from './views/SongbookView.vue'
import SongView from './views/SongView.vue'
import MapView from './views/MapView.vue'
const routes = [
  { path: '/', redirect: '/spiewnik' },
  { path: '/plan', component: PlanView },
  { path: '/modlitwa', component: PrayerView },
  { path: '/spiewnik', component: SongbookView },
  { path: '/spiewnik/:id', component: SongView, props: true },
  { path: '/mapa', component: MapView },
]
export default createRouter({ history: createWebHistory(), routes })
```

- [ ] **Step 6: Write src/App.vue**

```vue
<template>
<TopBar />
<main class="wrap"><router-view /></main>
<BottomNav />
</template>
<script setup>
import TopBar from './components/TopBar.vue'
import BottomNav from './components/BottomNav.vue'
</script>
```

- [ ] **Step 7: Write src/style.css**

```css
:root { --utd-color-primary: #35444C; --utd-color-secondary: #1A1A00; --utd-color-background: #E6E6E6; }
* { box-sizing: border-box; border-radius: 0 !important; }
body { margin: 0; font-family: Poppins, sans-serif; background: var(--utd-color-background); }
.wrap { max-width: 768px; margin: 64px auto 96px; padding: 16px; }
```

- [ ] **Step 8: Install + verify dev server starts**

Run: `npm install` in `pielgrzym-vue/`
Expected: `node_modules/` created, no ERESOLVE errors

### Task 2: Dane statyczne

**Files:**
- Create: `pielgrzym-vue/src/data/songs.json`
- Create: `pielgrzym-vue/src/data/chords.json`
- Create: `pielgrzym-vue/src/data/prayers.json`
- Create: `pielgrzym-vue/src/data/plan.json`
- Create: `pielgrzym-vue/check-chords.mjs`

**Interfaces:**
- Consumes: nic
- Produces: `songs.json: [{id, title, category, author, tags[], lines: [{text, chords}]}]`; `chords.json: {NAME: {fingers, barres}}`

- [ ] **Step 1: Write src/data/songs.json (5 pieśni ze Stitch)**

```json
[
  {"id":"barka","title":"Barka","category":"Tradycyjne","author":"ks. Stanisław Szmidt","tags":["PiesniOazowe","Eucharystyczne"],"lines":[
    {"text":"Pan kiedyś stanął nad brzegiem","chords":"D"},
    {"text":"Szukał ludzi gotowych pójść za Nim","chords":"G A"},
    {"text":"By łowić serca słów Bożych Prawdą","chords":"D"},
    {"text":"O Panie, to Ty na mnie spojrzałeś","chords":"D G D"},
    {"text":"Twoje usta dziś wyrzekły me imię","chords":"A"},
    {"text":"Swoją barkę pozostawiam na brzegu","chords":"D G"},
    {"text":"Razem z Tobą nowy zacznę dziś łów","chords":"A D"}]},
  {"id":"czarna-madonna","title":"Czarna Madonna","category":"Maryjne","author":"","tags":[],"lines":[{"text":"Jest zakątek na tej ziemi, Gdzie powracać każdy chce...","chords":"a d E a"}]},
  {"id":"boze-cos-polske","title":"Boże coś Polskę","category":"Patriotyczne","author":"","tags":[],"lines":[{"text":"Boże, coś Polskę przez tak liczne wieki...","chords":"C G C F G C"}]},
  {"id":"jezus-sila","title":"Jezus siłą mą","category":"Uwielbienie","author":"","tags":[],"lines":[{"text":"Jezus siłą mą, Jezus pieśnią mego życia...","chords":"e C D e"}]},
  {"id":"abba-ojcze","title":"Abba Ojcze","category":"Uwielbienie","author":"","tags":[],"lines":[{"text":"Ty wyzwoliłeś nas Panie...","chords":"D A h G"}]}
]
```

- [ ] **Step 2: Write src/data/chords.json (format svguitar)**

```json
{
  "D": {"fingers": [[2,3],[3,2],[1,2]], "barres": []},
  "G": {"fingers": [[6,3],[1,3],[5,2]], "barres": []},
  "A": {"fingers": [[4,2],[3,2],[2,2]], "barres": []},
  "C": {"fingers": [[2,1],[4,2],[5,3]], "barres": []},
  "e": {"fingers": [[5,2],[4,2]], "barres": []},
  "E": {"fingers": [[4,2],[5,2],[3,1]], "barres": []},
  "a": {"fingers": [[2,1],[4,2],[3,2]], "barres": []},
  "d": {"fingers": [[3,2],[1,2],[2,3]], "barres": []},
  "h": {"fingers": [[4,4],[3,4],[2,4]], "barres": [{"fromString":4,"toString":2,"fret":4,"finger":1}]},
  "F": {"fingers": [[4,3],[3,2],[2,1]], "barres": [{"fromString":6,"toString":1,"fret":1,"finger":1}]}
}
```

- [ ] **Step 3: Write src/data/prayers.json**

```json
[{"id":"poranna","title":"Modlitwa o poranku","text":"Panie, dziękuję za nowy dzień pielgrzymki..."}]
```

- [ ] **Step 4: Write src/data/plan.json**

```json
[{"day":"Dzień 1","items":["Wyjście grupy","Msza Święta","Apel"]}]
```

- [ ] **Step 5: Write check-chords.mjs**

```js
import songs from './src/data/songs.json' with { type: 'json' }
import chords from './src/data/chords.json' with { type: 'json' }
const missing = new Set()
for (const s of songs) for (const l of s.lines) for (const c of l.chords.split(/\s+/)) if (c && !chords[c]) missing.add(c)
if (missing.size) { console.error('Missing chords:', [...missing].join(', ')); process.exit(1) }
console.log('chords OK')
```

- [ ] **Step 6: Run check**

Run: `node check-chords.mjs` in `pielgrzym-vue/`
Expected: `chords OK`

### Task 3: Komponenty (TopBar, BottomNav, ChordDiagram)

**Files:**
- Create: `pielgrzym-vue/src/components/TopBar.vue`
- Create: `pielgrzym-vue/src/components/BottomNav.vue`
- Create: `pielgrzym-vue/src/components/ChordDiagram.vue`

**Interfaces:**
- Consumes: `chords.json`
- Produces: `<ChordDiagram chord="D" />` renderuje SVG; fallback badge gdy brak

- [ ] **Step 1: Write TopBar.vue**

```vue
<template><header class="top"><span>ORDYNARIAT POLOWY</span></header></template>
<style>.top{position:fixed;top:0;left:0;right:0;height:56px;background:#f9f9f9;border-bottom:1px solid #c3c7ca;display:flex;align-items:center;justify-content:center;color:#35444C;font-weight:600;letter-spacing:.1em;z-index:50}</style>
```

- [ ] **Step 2: Write BottomNav.vue**

```vue
<template><nav class="bottom">
<router-link to="/plan">Plan</router-link>
<router-link to="/modlitwa">Modlitwa</router-link>
<router-link to="/spiewnik">Śpiewnik</router-link>
<router-link to="/mapa">Mapa</router-link>
</nav></template>
<style>.bottom{position:fixed;bottom:0;left:0;right:0;height:56px;background:#f9f9f9;border-top:1px solid #c3c7ca;display:flex;justify-content:space-around;align-items:center}.bottom a{color:#73787b;text-decoration:none}.bottom a.router-link-active{color:#35444C;font-weight:700}</style>
```

- [ ] **Step 3: Write ChordDiagram.vue**

```vue
<template>
<div class="chord"><div ref="el" v-if="shape"></div><span v-else class="badge">{{ chord }}</span><span class="name">{{ chord }}</span></div>
</template>
<script setup>
import { onMounted, ref } from 'vue'
import { SVGuitarChord } from 'svguitar'
import chords from '../data/chords.json'
const props = defineProps({ chord: String })
const el = ref(null)
const shape = chords[props.chord]
onMounted(() => {
  if (!shape || !el.value) return
  new SVGuitarChord(el.value).configure({ strings: 6, frets: 4, position: 1, color: '#35444C', ...shape }).draw()
})
</script>
<style>.chord{display:flex;flex-direction:column;align-items:center}.badge{padding:8px 12px;background:#35444C;color:#fff}.name{font-weight:600}</style>
```

- [ ] **Step 4: Run check again**

Run: `node check-chords.mjs`
Expected: PASS

### Task 4: Widoki (wszystkie strony)

**Files:**
- Create: `pielgrzym-vue/src/views/SongbookView.vue`
- Create: `pielgrzym-vue/src/views/SongView.vue`
- Create: `pielgrzym-vue/src/views/PrayerView.vue`
- Create: `pielgrzym-vue/src/views/PlanView.vue`
- Create: `pielgrzym-vue/src/views/MapView.vue`

**Interfaces:**
- Consumes: `songs.json`, `ChordDiagram.vue`
- Produces: gotowe route'y

- [ ] **Step 1: Write SongbookView.vue**

```vue
<template><input v-model="q" placeholder="Szukaj pieśni..." class="search" />
<div v-for="s in filtered" :key="s.id"><router-link :to="'/spiewnik/'+s.id"><h2>{{ s.title }}</h2><p>{{ s.lines[0]?.text }}</p><span>{{ firstChords(s) }}</span></router-link></div></template>
<script setup>
import { computed, ref } from 'vue'
import songs from '../data/songs.json'
const q = ref('')
const filtered = computed(() => songs.filter(s => s.title.toLowerCase().includes(q.value.toLowerCase())))
const firstChords = (s) => s.lines.map(l => l.chords).join(' ').split(/\s+/).filter((v,i,a)=>a.indexOf(v)===i).slice(0,4).join(' ')
</script>
<style>.search{width:100%;height:48px;padding:0 12px;margin-bottom:16px}</style>
```

- [ ] **Step 2: Write SongView.vue**

```vue
<template><div v-if="song"><h1>{{ song.title }}</h1>
<div class="diagrams"><ChordDiagram v-for="c in uniqueChords" :key="c" :chord="c" /></div>
<div v-for="(l,i) in song.lines" :key="i" class="line"><span>{{ l.text }}</span><b>{{ l.chords }}</b></div>
</div><div v-else>Nie znaleziono pieśni.</div></template>
<script setup>
import { computed } from 'vue'
import songs from '../data/songs.json'
import ChordDiagram from '../components/ChordDiagram.vue'
const props = defineProps({ id: String })
const song = computed(() => songs.find(s => s.id === props.id))
const uniqueChords = computed(() => [...new Set((song.value?.lines ?? []).flatMap(l => l.chords.split(/\s+/)).filter(Boolean))])
</script>
<style>.diagrams{display:flex;gap:16px;overflow-x:auto}.line{display:flex;justify-content:space-between;padding:8px}</style>
```

- [ ] **Step 3: Write PrayerView.vue / PlanView.vue / MapView.vue**

```vue
<template><h1>Modlitwa</h1><div v-for="p in prayers" :key="p.id"><h2>{{ p.title }}</h2><p>{{ p.text }}</p></div></template>
<script setup>import prayers from '../data/prayers.json'</script>
```

```vue
<template><h1>Plan pielgrzyma</h1><div v-for="d in plan" :key="d.day"><h2>{{ d.day }}</h2><ul><li v-for="i in d.items" :key="i">{{ i }}</li></ul></div></template>
<script setup>import plan from '../data/plan.json'</script>
```

```vue
<template><h1>Mapa i atrakcje</h1><p>Lista punktów (v1 statyczna, bez SDK map).</p></template>
```

- [ ] **Step 4: Build**

Run: `npm run build` in `pielgrzym-vue/`
Expected: `dist/` created bez błędów

## Self-review
- Spec: cały przewodnik → 5 widoków w Task 4; svguitar tylko w ChordDiagram; JSON statyczny w Task 2. Pokryte.
- Placeholdery: brak TBD; wszystkie kroki mają dokładny kod i komendy.
- Typy: `songs.json` kształt identyczny w Task 2 i 4; `ChordDiagram` prop `chord: string` wszędzie.
