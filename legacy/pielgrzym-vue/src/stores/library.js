// Store danych: startuje natychmiast z localStorage (fallback: bundel),
// API tylko odświeża w tle (stale-while-revalidate) — wolny mock nie blokuje UI.
// Tu też: zapisane punkty mapy i ulubione modlitwy (trwałe w localStorage).
import { defineStore } from 'pinia'
import { fetchRemote } from '../api.js'
import bundledSongs from '../data/songs.json'
import bundledPlan from '../data/plan.json'
import seedPlaces from '../data/places.json'

const LS = { songs: 'pielgrzym:songs', plan: 'pielgrzym:plan', points: 'pielgrzym:points', favs: 'pielgrzym:favs' }
const read = (k, fb) => {
  try {
    const v = localStorage.getItem(k)
    return v ? JSON.parse(v) : fb
  } catch {
    return fb
  }
}
const write = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* tryb prywatny itp. — apka działa na bundlu */
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export const useLibraryStore = defineStore('library', {
  state: () => ({
    songs: read(LS.songs, bundledSongs),
    plan: read(LS.plan, bundledPlan),
    points: read(LS.points, seedPlaces),
    favs: read(LS.favs, []),
    _refreshing: false,
  }),
  actions: {
    // Dane są od razu (cache/bundel); w tle jedno odświeżenie z API.
    ensureSongs() {
      this.refresh()
      return Promise.resolve(this.songs)
    },
    ensurePlan() {
      this.refresh()
      return Promise.resolve(this.plan)
    },
    async refresh() {
      if (this._refreshing) return
      this._refreshing = true
      try {
        const [songs, plan] = await Promise.allSettled([fetchRemote('/songs'), fetchRemote('/plan')])
        if (songs.status === 'fulfilled' && songs.value && !same(songs.value, this.songs)) {
          this.songs = songs.value
          write(LS.songs, songs.value)
        }
        if (plan.status === 'fulfilled' && plan.value && !same(plan.value, this.plan)) {
          this.plan = plan.value
          write(LS.plan, plan.value)
        }
      } finally {
        this._refreshing = false
      }
    },
    savePoint(p) {
      if (!this.points.some((x) => x.id === p.id)) {
        this.points = [...this.points, p]
        write(LS.points, this.points)
      }
    },
    removePoint(id) {
      this.points = this.points.filter((x) => x.id !== id)
      write(LS.points, this.points)
    },
    toggleFav(id) {
      this.favs = this.favs.includes(id) ? this.favs.filter((x) => x !== id) : [...this.favs, id]
      write(LS.favs, this.favs)
    },
  },
})
