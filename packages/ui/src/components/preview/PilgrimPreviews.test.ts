import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it } from 'vitest'
import type { Component } from 'vue'
import type { NewsItem, PilgrimageDocument, PilgrimageEvent, PlanDay, Prayer, Song } from '@ordynariat/shared'
import PilgrimSongPreview from './PilgrimSongPreview.vue'
import PilgrimPrayerPreview from './PilgrimPrayerPreview.vue'
import PilgrimPlanPreview from './PilgrimPlanPreview.vue'
import PilgrimNewsPreview from './PilgrimNewsPreview.vue'
import PilgrimDocumentsPreview from './PilgrimDocumentsPreview.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  missingWarn: false,
  fallbackWarn: false,
  messages: { pl: {} },
})

const mountPreview = (component: Component, props: Record<string, unknown>) =>
  mount(component, { props, global: { plugins: [Quasar, i18n] } })

const backButton = (wrapper: ReturnType<typeof mountPreview>) =>
  wrapper.findAll('button').find((button) => button.text().includes('Wróć'))

afterEach(() => {
  document.body.innerHTML = ''
})

const songs: Song[] = [
  {
    id: 's1',
    pilgrimage: 'p1',
    slug: 'barka',
    title: 'Barka',
    category: 'Marynarska',
    lines: [
      { text: 'Pan kiedyś stanął nad brzegiem', chords: 'e a' },
      { text: 'Szukał ludzi gotowych pójść za Nim', chords: 'h7' },
    ],
    isPublished: true,
  },
]

describe('PilgrimSongPreview', () => {
  it('pokazuje listę pieśni z kategoriami i znormalizowanymi akordami', async () => {
    const wrapper = mountPreview(PilgrimSongPreview, { songs, emptyTitle: 'Brak pieśni' })
    await flushPromises()

    expect(wrapper.text()).toContain('Barka')
    expect(wrapper.text()).toContain('Marynarska')
    expect(wrapper.text()).toContain('Em')
    expect(wrapper.text()).toContain('Am')
    expect(wrapper.text()).toContain('Bm7')
    expect(wrapper.text()).not.toContain('Brak pieśni')

    wrapper.unmount()
  })

  it('po wybraniu pieśni pokazuje tekst z akordami i wraca do listy', async () => {
    const wrapper = mountPreview(PilgrimSongPreview, { songs, emptyTitle: 'Brak pieśni' })
    await flushPromises()

    await wrapper.get('.q-item').trigger('click')

    expect(wrapper.text()).toContain('Pan kiedyś stanął nad brzegiem')
    const chordButton = wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label') === 'Em Am')
    expect(chordButton).toBeDefined()

    const back = backButton(wrapper)
    expect(back).toBeDefined()
    await back?.trigger('click')

    expect(wrapper.text()).toContain('Barka')

    wrapper.unmount()
  })

  it('w podglądzie nie ma akcji edycji ani usuwania', async () => {
    const wrapper = mountPreview(PilgrimSongPreview, { songs, emptyTitle: 'Brak pieśni' })
    await flushPromises()
    await wrapper.get('.q-item').trigger('click')

    expect(wrapper.text()).not.toMatch(/Edytuj|Usuń/i)

    wrapper.unmount()
  })

  it('pusta lista pokazuje EmptyState', async () => {
    const wrapper = mountPreview(PilgrimSongPreview, { songs: [], emptyTitle: 'Brak pieśni' })
    await flushPromises()

    expect(wrapper.text()).toContain('Brak pieśni')
    expect(wrapper.find('.q-item').exists()).toBe(false)

    wrapper.unmount()
  })
})

const prayers: Prayer[] = [
  {
    id: 'pr1',
    pilgrimage: 'p1',
    slug: 'modlitwa',
    title: 'Modlitwa poranna',
    subtitle: 'Na dobry początek dnia',
    category: 'Codzienne',
    body: 'Zdanie jeden. Zdanie dwa. Zdanie trzy. Zdanie cztery.',
    isPublished: true,
  },
]

describe('PilgrimPrayerPreview', () => {
  it('pokazuje listę modlitw z podtytułem i kategorią', async () => {
    const wrapper = mountPreview(PilgrimPrayerPreview, { prayers, emptyTitle: 'Brak modlitw' })
    await flushPromises()

    expect(wrapper.text()).toContain('Modlitwa poranna')
    expect(wrapper.text()).toContain('Na dobry początek dnia')
    expect(wrapper.text()).toContain('Codzienne')

    wrapper.unmount()
  })

  it('po wybraniu modlitwy dzieli treść na sekcje i wraca do listy', async () => {
    const wrapper = mountPreview(PilgrimPrayerPreview, { prayers, emptyTitle: 'Brak modlitw' })
    await flushPromises()

    await wrapper.get('.q-item').trigger('click')

    const sections = wrapper.findAll('.prayer-section')
    expect(sections).toHaveLength(2)
    expect(sections[0]?.text()).toContain('Zdanie jeden.')
    expect(sections[0]?.text()).toContain('Zdanie trzy.')
    expect(sections[1]?.text()).toBe('Zdanie cztery.')

    const back = backButton(wrapper)
    expect(back).toBeDefined()
    await back?.trigger('click')
    expect(wrapper.text()).toContain('Modlitwa poranna')

    wrapper.unmount()
  })

  it('pusta lista pokazuje EmptyState', async () => {
    const wrapper = mountPreview(PilgrimPrayerPreview, { prayers: [], emptyTitle: 'Brak modlitw' })
    await flushPromises()

    expect(wrapper.text()).toContain('Brak modlitw')

    wrapper.unmount()
  })
})

const days: PlanDay[] = [
  {
    id: 'd1',
    pilgrimage: 'p1',
    date: '2026-08-15',
    dayNumber: 1,
    route: 'Trasa dnia',
    isPublished: true,
    groups: [],
  },
]

const event: PilgrimageEvent = {
  id: 'e1',
  pilgrimage: 'p1',
  day: 'd1',
  slug: 'msza',
  title: 'Msza poranna',
  type: 'mass',
  startsAt: '2026-08-15T08:00:00Z',
  endsAt: '2026-08-15T09:00:00Z',
  placeName: 'Kościół parafialny',
  address: 'ul. Przykładowa 1',
  description: 'Opis wydarzenia',
  tips: ['Weź parasol'],
  contactName: 'Anna Przykładowa',
  contactRole: 'Przewodniczka',
  contactPhone: '+48 500 600 700',
}

const eventsByDay = new Map<string, PilgrimageEvent[]>([['d1', [event]]])

describe('PilgrimPlanPreview', () => {
  it('pokazuje dni i wydarzenia', async () => {
    const wrapper = mountPreview(PilgrimPlanPreview, {
      days,
      eventsByDay,
      pilgrimageName: 'Pielgrzymka próbna',
      emptyTitle: 'Brak planu',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Dzień 1')
    expect(wrapper.text()).toContain('Trasa dnia')
    expect(wrapper.text()).toContain('Msza poranna')
    expect(wrapper.text()).toContain('Kościół parafialny')
    expect(wrapper.text()).toContain('10:00')

    wrapper.unmount()
  })

  it('po wybraniu wydarzenia pokazuje szczegóły i wraca do planu', async () => {
    const wrapper = mountPreview(PilgrimPlanPreview, {
      days,
      eventsByDay,
      emptyTitle: 'Brak planu',
    })
    await flushPromises()

    await wrapper.get('.q-item').trigger('click')

    expect(wrapper.get('[data-testid="plan-event-back"]')).toBeTruthy()
    expect(wrapper.text()).toContain('10:00')
    expect(wrapper.text()).toContain('Kościół parafialny')
    expect(wrapper.text()).toContain('Opis wydarzenia')
    expect(wrapper.text()).toContain('Weź parasol')
    expect(wrapper.text()).toContain('Anna Przykładowa')
    expect(wrapper.text()).toContain('Przewodniczka')
    expect(wrapper.get('a[href="tel:+48500600700"]')).toBeTruthy()

    await wrapper.get('[data-testid="plan-event-back"]').trigger('click')
    expect(wrapper.text()).toContain('Msza poranna')

    wrapper.unmount()
  })

  it('brak dni pokazuje EmptyState', async () => {
    const wrapper = mountPreview(PilgrimPlanPreview, {
      days: [],
      eventsByDay: new Map(),
      emptyTitle: 'Brak planu',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Brak planu')

    wrapper.unmount()
  })
})

const newsItems: NewsItem[] = [
  {
    id: 'n1',
    pilgrimage: 'p1',
    title: 'Zbiórka przed wyjazdem',
    excerpt: 'Krótki opis aktualności',
    body: 'Pełna treść aktualności',
    groups: [],
    authorName: 'jan.kowalski@example.com',
    authorRole: 'Organizator',
    publishedAt: '2026-08-01T10:00:00Z',
    isPublished: true,
  },
]

describe('PilgrimNewsPreview', () => {
  it('pokazuje karty aktualności z treścią i zamaskowanym autorem', async () => {
    const wrapper = mountPreview(PilgrimNewsPreview, {
      items: newsItems,
      resolveImageSrc: () => undefined,
      resolveFileHref: () => undefined,
      emptyTitle: 'Brak aktualności',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Zbiórka przed wyjazdem')
    expect(wrapper.text()).toContain('Krótki opis aktualności')
    expect(wrapper.text()).toContain('Pełna treść aktualności')
    expect(wrapper.text()).toContain('Organizator')
    expect(wrapper.text()).not.toContain('@example.com')

    wrapper.unmount()
  })

  it('otwiera szczegóły aktualności w dialogu', async () => {
    const wrapper = mountPreview(PilgrimNewsPreview, {
      items: newsItems,
      resolveImageSrc: () => undefined,
      resolveFileHref: () => undefined,
      emptyTitle: 'Brak aktualności',
    })
    await flushPromises()

    await wrapper.get('[data-testid="news-open-detail"]').trigger('click')
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="news-detail-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Zbiórka przed wyjazdem')
    expect(dialog?.textContent).toContain('Pełna treść aktualności')

    wrapper.unmount()
  })

  it('pusta lista pokazuje EmptyState', async () => {
    const wrapper = mountPreview(PilgrimNewsPreview, {
      items: [],
      resolveImageSrc: () => undefined,
      resolveFileHref: () => undefined,
      emptyTitle: 'Brak aktualności',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Brak aktualności')

    wrapper.unmount()
  })
})

const documents: PilgrimageDocument[] = [
  {
    id: 'doc1',
    pilgrimage: 'p1',
    name: 'Regulamin pielgrzymki',
    description: 'Zasady uczestnictwa',
    file: 'regulamin.pdf',
    isPublished: true,
  },
  {
    id: 'doc2',
    pilgrimage: 'p1',
    name: 'Strona sanktuarium',
    fileUrl: 'https://example.com/sanktuarium',
    isPublished: true,
  },
]

const resolveDocUrl = (doc: PilgrimageDocument): string | undefined =>
  doc.fileUrl ?? (doc.file ? `/files/${doc.file}` : undefined)

describe('PilgrimDocumentsPreview', () => {
  it('pokazuje dokumenty, podgląd PDF, link zewnętrzny i podpowiedź odbioru', async () => {
    const wrapper = mountPreview(PilgrimDocumentsPreview, {
      documents,
      resolveDocUrl,
      pickupHint: 'Odbiór w biurze parafialnym',
      emptyTitle: 'Brak dokumentów',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Regulamin pielgrzymki')
    expect(wrapper.text()).toContain('Zasady uczestnictwa')
    expect(wrapper.text()).toContain('Strona sanktuarium')
    expect(wrapper.find('[data-testid="document-preview"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="document-open-link"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Odbiór w biurze parafialnym')

    wrapper.unmount()
  })

  it('pusta lista pokazuje EmptyState', async () => {
    const wrapper = mountPreview(PilgrimDocumentsPreview, {
      documents: [],
      resolveDocUrl,
      emptyTitle: 'Brak dokumentów',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Brak dokumentów')

    wrapper.unmount()
  })
})
