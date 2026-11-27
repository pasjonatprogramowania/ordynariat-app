import { flushPromises, mount } from '@vue/test-utils'
import { Quasar, QSelect } from 'quasar'
import { describe, expect, it } from 'vitest'
import AdminMobileSort from '../AdminMobileSort.vue'

describe('AdminMobileSort', () => {
  const columns = [
    { name: 'lastName', label: 'Nazwisko', sortable: true },
    { name: 'status', label: 'Status', sortable: true },
    { name: 'actions', label: 'Akcje', sortable: false },
  ]

  it('buduje opcje rosnąco i malejąco wyłącznie dla kolumn sortable', async () => {
    const wrapper = mount(AdminMobileSort, {
      props: { columns, sortBy: 'lastName', descending: false },
      global: { plugins: [Quasar] },
    })
    await flushPromises()

    const select = wrapper.findComponent(QSelect)
    expect(select.exists()).toBe(true)
    const options = select.props('options') as Array<{ label: string; value: string }>
    expect(options.map((o) => o.value)).toEqual([
      'lastName:asc',
      'lastName:desc',
      'status:asc',
      'status:desc',
    ])
    wrapper.unmount()
  })

  it('emituje change z wybranym sortBy i descending po zmianie opcji', async () => {
    const wrapper = mount(AdminMobileSort, {
      props: { columns, sortBy: 'lastName', descending: false },
      global: { plugins: [Quasar] },
    })
    await flushPromises()

    const select = wrapper.findComponent(QSelect)
    await select.vm.$emit('update:modelValue', 'status:desc')
    await flushPromises()

    expect(wrapper.emitted('change')?.[0]?.[0]).toEqual({ sortBy: 'status', descending: true })
    wrapper.unmount()
  })
})
