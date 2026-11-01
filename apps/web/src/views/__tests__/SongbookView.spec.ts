import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { QChip, QIcon, QInput, QItem, QItemLabel, QItemSection, QList, Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SongbookView from '../SongbookView.vue'

const { songs } = vi.hoisted(() => ({
  songs: [
    {
      id: 'song-1',
      pilgrimage: 'pil-1',
      slug: 'rozaniec',
      title: 'Różaniec',
      category: 'Maryjne',
      tags: ['Tradycyjne'],
      lines: [{ text: 'Zdrowaś Maryjo, łaski pełna', chords: '' }],
      isPublished: true,
    },
    {
      id: 'song-2',
      pilgrimage: 'pil-1',
      slug: 'barka',
      title: 'Barka',
      category: 'Maryjne',
      tags: ['Eucharystyczne'],
      lines: [{ text: 'Pan kiedyś stanął nad brzegiem', chords: 'G' }],
      isPublished: true,
    },
  ],
}))

vi.mock('@/stores/library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/library')>()
  return { ...actual, useLibraryStore: () => ({ songs, loading: false }) }
})

async function mountSongbook() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/spiewnik', name: 'spiewnik', component: { template: '<div />' } },
      { path: '/spiewnik/:slug', name: 'utwor', component: { template: '<div />' } },
    ],
  })
  await router.push('/spiewnik')
  await router.isReady()

  return mount(SongbookView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QChip, QIcon, QInput, QItem, QItemLabel, QItemSection, QList },
      stubs: { QPage: { template: '<main class="q-page"><slot /></main>' } },
    },
  })
}

describe('SongbookView', () => {
  it('renderuje chipsy tagów i przełącza filtr wielokrotnego wyboru', async () => {
    const wrapper = await mountSongbook()
    const chips = wrapper.get('[data-testid="songbook-tags"]').findAllComponents(QChip)

    expect(chips.map((chip: VueWrapper) => chip.text())).toEqual(['#Eucharystyczne', '#Tradycyjne'])
    expect(chips[1]?.classes()).toContain('q-chip--outline')

    await chips[1]?.trigger('click')

    const selected = wrapper
      .get('[data-testid="songbook-tags"]')
      .findAllComponents(QChip)
      .find((chip: VueWrapper) => chip.text() === '#Tradycyjne')
    expect(selected?.classes()).not.toContain('q-chip--outline')
    expect(wrapper.findAllComponents(QItem)).toHaveLength(1)
    expect(wrapper.text()).toContain('Różaniec')
  })

  it('filtruje po tekście pieśni i tagach', async () => {
    const wrapper = await mountSongbook()

    await wrapper.get('input').setValue('zdrowas')
    expect(wrapper.findAllComponents(QItem)).toHaveLength(1)
    expect(wrapper.text()).toContain('Różaniec')

    await wrapper.get('input').setValue('eucharystyczne')
    expect(wrapper.findAllComponents(QItem)).toHaveLength(1)
    expect(wrapper.text()).toContain('Barka')
  })
})
