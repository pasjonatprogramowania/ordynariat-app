import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { QBtn, QIcon, QItem, QItemSection, QList, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
import ReorderList from '../ReorderList.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const items = [
  { id: 'a', label: 'Alfa' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
]

/** Wiersz ma wysokość 44 px, odstęp 60 px: środki na 22, 82, 142 (happy-dom nie liczy układu). */
const ROW_STEP = 60
const ROW_HEIGHT = 44
afterEach(() => {
  vi.restoreAllMocks()
})

const mockRowGeometry = (): void => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const testId = this.getAttribute('data-testid') ?? ''
    const index = ['a', 'b', 'c'].findIndex((id) => testId === `reorder-row-${id}`)
    const top = index < 0 ? 0 : index * ROW_STEP
    return {
      top,
      bottom: top + ROW_HEIGHT,
      left: 0,
      right: 0,
      width: 0,
      height: ROW_HEIGHT,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect
  })
}

const mountList = () =>
  mount(ReorderList, {
    props: { items },
    slots: {
      default: ({ item }: { item: { label: string } }) => h('span', { class: 'content' }, item.label),
    },
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QIcon, QItem, QItemSection, QList },
    },
  })

const rowIds = (wrapper: ReturnType<typeof mountList>): string[] =>
  wrapper
    .findAll('[data-testid^="reorder-row-"]')
    .map((row) => (row.attributes('data-testid') ?? '').replace('reorder-row-', ''))

describe('ReorderList - lista z uchwytem (ADR-0074)', () => {
  it('pokazuje wiersze w kolejności items', () => {
    const wrapper = mountList()
    expect(rowIds(wrapper)).toEqual(['a', 'b', 'c'])
    expect(wrapper.get('[data-testid="reorder-row-b"] .content').text()).toBe('Beta')
  })

  it('uchwyt jest ukryty przed czytnikiem i poza kolejnością Tab (sterowanie klawiaturą = przyciski)', () => {
    const wrapper = mountList()
    const handle = wrapper.get('[data-testid="reorder-handle-b"]')
    expect(handle.attributes('aria-hidden')).toBe('true')
    expect(handle.attributes('tabindex')).toBe('-1')
  })

  it('przyciski góra / dół mają etykietę z nazwą zakładki dla czytnika ekranu', () => {
    const wrapper = mountList()
    expect(wrapper.get('[data-testid="reorder-up-b"]').attributes('aria-label')).toBe('Przesuń w górę: Beta')
    expect(wrapper.get('[data-testid="reorder-down-b"]').attributes('aria-label')).toBe('Przesuń w dół: Beta')
  })

  it('przycisk w górę emituje move z indeksem o jeden wyżej', async () => {
    const wrapper = mountList()
    await wrapper.get('[data-testid="reorder-up-c"]').trigger('click')
    expect(wrapper.emitted('move')).toEqual([['c', 1]])
  })

  it('przycisk w dół emituje move z indeksem o jeden niżej', async () => {
    const wrapper = mountList()
    await wrapper.get('[data-testid="reorder-down-a"]').trigger('click')
    expect(wrapper.emitted('move')).toEqual([['a', 1]])
  })

  it('w górę pierwszego i w dół ostatniego przyciski są wyłączone', () => {
    const wrapper = mountList()
    expect(wrapper.get('[data-testid="reorder-up-a"]').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[data-testid="reorder-down-c"]').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[data-testid="reorder-down-a"]').attributes('aria-disabled')).not.toBe('true')
  })

  it('przeciągnięcie uchwytem w dół emituje move na nowy indeks', async () => {
    mockRowGeometry()
    const wrapper = mountList()
    const handle = wrapper.get('[data-testid="reorder-handle-a"]')
    // Środek „Alfa” to 22 px; przesunięcie o 70 px stawia go za „Betą” (środek 82 px).
    await handle.trigger('pointerdown', { clientY: 22, pointerId: 1 })
    await handle.trigger('pointermove', { clientY: 92, pointerId: 1 })
    await handle.trigger('pointerup', { clientY: 92, pointerId: 1 })
    expect(wrapper.emitted('move')).toEqual([['a', 1]])
  })

  it('upuszczenie dokładnie na środku sąsiedniego wiersza (w dół i w górę) zmienia pozycję (ADR-0075)', async () => {
    mockRowGeometry()
    const wrapper = mountList()
    await wrapper
      .get('[data-testid="reorder-handle-a"]')
      .trigger('pointerdown', { clientY: 22, pointerId: 1 })
    await wrapper
      .get('[data-testid="reorder-handle-a"]')
      .trigger('pointermove', { clientY: 82, pointerId: 1 })
    await wrapper.get('[data-testid="reorder-handle-a"]').trigger('pointerup', { clientY: 82, pointerId: 1 })

    await wrapper
      .get('[data-testid="reorder-handle-c"]')
      .trigger('pointerdown', { clientY: 142, pointerId: 2 })
    await wrapper
      .get('[data-testid="reorder-handle-c"]')
      .trigger('pointermove', { clientY: 82, pointerId: 2 })
    await wrapper.get('[data-testid="reorder-handle-c"]').trigger('pointerup', { clientY: 82, pointerId: 2 })

    expect(wrapper.emitted('move')).toEqual([
      ['a', 1],
      ['c', 1],
    ])
  })

  it('przeciągnięcie bez przekroczenia połowy sąsiada nic nie zmienia', async () => {
    mockRowGeometry()
    const wrapper = mountList()
    const handle = wrapper.get('[data-testid="reorder-handle-a"]')
    await handle.trigger('pointerdown', { clientY: 22, pointerId: 1 })
    await handle.trigger('pointermove', { clientY: 30, pointerId: 1 })
    await handle.trigger('pointerup', { clientY: 30, pointerId: 1 })
    expect(wrapper.emitted('move')).toBeUndefined()
  })

  it('anulowanie gestu (pointercancel) nie przenosi wiersza', async () => {
    mockRowGeometry()
    const wrapper = mountList()
    const handle = wrapper.get('[data-testid="reorder-handle-a"]')
    await handle.trigger('pointerdown', { clientY: 22, pointerId: 1 })
    await handle.trigger('pointermove', { clientY: 120, pointerId: 1 })
    await handle.trigger('pointercancel', { clientY: 120, pointerId: 1 })
    // Po anulowaniu stan gestu jest wyczyszczony: późne pointerup nie emituje move.
    await handle.trigger('pointerup', { clientY: 120, pointerId: 1 })
    expect(wrapper.emitted('move')).toBeUndefined()
  })

  it('pointerup z innego palca nie kończy gestu; właściwy pointerup emituje move', async () => {
    mockRowGeometry()
    const wrapper = mountList()
    const handle = wrapper.get('[data-testid="reorder-handle-a"]')
    await handle.trigger('pointerdown', { clientY: 22, pointerId: 1 })
    await handle.trigger('pointermove', { clientY: 92, pointerId: 1 })
    await handle.trigger('pointerup', { clientY: 22, pointerId: 2 })
    expect(wrapper.emitted('move')).toBeUndefined()
    await handle.trigger('pointerup', { clientY: 92, pointerId: 1 })
    expect(wrapper.emitted('move')).toEqual([['a', 1]])
  })

  it('pointercancel z innego palca nie anuluje gestu', async () => {
    mockRowGeometry()
    const wrapper = mountList()
    const handle = wrapper.get('[data-testid="reorder-handle-a"]')
    await handle.trigger('pointerdown', { clientY: 22, pointerId: 1 })
    await handle.trigger('pointermove', { clientY: 92, pointerId: 1 })
    await handle.trigger('pointercancel', { clientY: 92, pointerId: 2 })
    await handle.trigger('pointerup', { clientY: 92, pointerId: 1 })
    expect(wrapper.emitted('move')).toEqual([['a', 1]])
  })
})

type Row = { id: string; label: string }

/** Rodzic przestawia listę po `move`, tak jak store w aplikacji. */
const mountReordering = () => {
  const Harness = defineComponent({
    setup() {
      const list = ref<Row[]>([...items])
      const onMove = (id: string, toIndex: number): void => {
        const next = [...list.value]
        const [row] = next.splice(
          next.findIndex((item) => item.id === id),
          1,
        )
        if (row) next.splice(toIndex, 0, row)
        list.value = next
      }
      return () =>
        h(
          ReorderList,
          { items: list.value, onMove },
          { default: ({ item }: { item: Row }) => h('span', { class: 'content' }, item.label) },
        )
    },
  })
  return mount(Harness, {
    attachTo: document.body,
    global: { plugins: [Quasar, i18n], components: { QBtn, QIcon, QItem, QItemSection, QList } },
  })
}

describe('ReorderList - fokus po przestawieniu (klawiatura, czytnik ekranu)', () => {
  it('po przesunięciu w górę fokus zostaje na przycisku „w górę” tego samego wiersza', async () => {
    const wrapper = mountReordering()
    const up = wrapper.get('[data-testid="reorder-up-c"]')
    ;(up.element as HTMLElement).focus()
    await up.trigger('click')
    await nextTick()
    expect(document.activeElement?.getAttribute('data-testid')).toBe('reorder-up-c')
    wrapper.unmount()
  })

  it('gdy przycisk na krawędzi się wyłącza, fokus przechodzi na przeciwny przycisk tego wiersza', async () => {
    const wrapper = mountReordering()
    const up = wrapper.get('[data-testid="reorder-up-b"]')
    ;(up.element as HTMLElement).focus()
    await up.trigger('click')
    await nextTick()
    expect(wrapper.get('[data-testid="reorder-up-b"]').attributes('aria-disabled')).toBe('true')
    expect(document.activeElement?.getAttribute('data-testid')).toBe('reorder-down-b')
    wrapper.unmount()
  })
})
