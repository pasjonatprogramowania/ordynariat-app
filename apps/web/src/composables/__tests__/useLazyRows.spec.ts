import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { useLazyRows, type UseLazyRowsReturn } from '../useLazyRows'

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = []

  readonly elements = new Set<Element>()
  readonly unobserve = vi.fn((target: Element) => this.elements.delete(target))
  readonly disconnect = vi.fn(() => this.elements.clear())

  private readonly callback: IntersectionObserverCallback

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    MockIntersectionObserver.instances.push(this)
  }

  observe(target: Element): void {
    this.elements.add(target)
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  trigger(target: Element, isIntersecting = true): void {
    const entry = { target, isIntersecting } as IntersectionObserverEntry
    this.callback([entry], this as unknown as IntersectionObserver)
  }
}

const originalIntersectionObserver = globalThis.IntersectionObserver
const wrappers: VueWrapper[] = []

function mountRows(): { api: UseLazyRowsReturn; wrapper: VueWrapper; hideA: () => Promise<void> } {
  let api!: UseLazyRowsReturn
  const showA = ref(true)
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useLazyRows()
        return () =>
          h('ul', [
            showA.value
              ? h(
                  'li',
                  { ref: (el: unknown) => api.observe(el as Element | null, 'a') },
                  api.isVisible('a') ? 'A' : '',
                )
              : null,
            h(
              'li',
              { ref: (el: unknown) => api.observe(el as Element | null, 'b') },
              api.isVisible('b') ? 'B' : '',
            ),
          ])
      },
    }),
  )
  wrappers.push(wrapper)
  const hideA = async (): Promise<void> => {
    showA.value = false
    await wrapper.vm.$nextTick()
  }
  return { api, wrapper, hideA }
}

function currentObserver(): MockIntersectionObserver {
  const observer = MockIntersectionObserver.instances.at(-1)
  if (!observer) throw new Error('IntersectionObserver nie powstał')
  return observer
}

function firstObserved(observer: MockIntersectionObserver): Element {
  const target = [...observer.elements][0]
  if (!target) throw new Error('brak obserwowanych elementów')
  return target
}

beforeEach(() => {
  MockIntersectionObserver.instances = []
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver
})

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount()
  if (originalIntersectionObserver === undefined) {
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')
  } else {
    globalThis.IntersectionObserver = originalIntersectionObserver
  }
})

describe('useLazyRows', () => {
  it('ukrywa wiersz do pierwszego przecięcia i ujawnia go na stałe', async () => {
    const { wrapper } = mountRows()
    expect(wrapper.text()).toBe('')

    const observer = currentObserver()
    const first = firstObserved(observer)
    observer.trigger(first)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toBe('A')

    observer.trigger(first, false)
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toBe('A')
  })

  it('używa jednego obserwatora na widok i odpina przecięty element', () => {
    mountRows()
    const observer = currentObserver()
    const first = firstObserved(observer)

    observer.trigger(first)

    expect(MockIntersectionObserver.instances).toHaveLength(1)
    expect(observer.unobserve).toHaveBeenCalledWith(first)
  })

  it('bez IntersectionObserver ujawnia wszystkie wiersze', () => {
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')

    const { wrapper } = mountRows()

    expect(wrapper.text()).toBe('AB')
  })

  it('odpina element usuniętego wiersza z listy', async () => {
    const { hideA } = mountRows()
    const observer = currentObserver()
    const first = firstObserved(observer)

    await hideA()

    expect(observer.unobserve).toHaveBeenCalledWith(first)
  })

  it('rozłącza obserwator przy odmontowaniu widoku', () => {
    mountRows()
    const observer = currentObserver()
    wrappers.pop()?.unmount()

    expect(observer.disconnect).toHaveBeenCalled()
  })
})
