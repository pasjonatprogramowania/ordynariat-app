import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import ListSkeleton from './ListSkeleton.vue'

describe('ListSkeleton', () => {
  it('renderuje placeholdery wierszy i chowa je przed czytnikiem ekranu', () => {
    const wrapper = mount(ListSkeleton, {
      props: { rows: 4 },
      global: { plugins: [Quasar] },
    })

    expect(wrapper.findAll('.q-item')).toHaveLength(4)
    expect(wrapper.findAll('.q-skeleton')).toHaveLength(12)
    expect(wrapper.find('.q-list').attributes('aria-hidden')).toBe('true')
  })
})
